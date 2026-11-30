from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

import events
import geo
import models
import schemas
from deps import FamilyContext, verify_module_permission

router = APIRouter(tags=["directory"])

DIRECTORY_READ = verify_module_permission(models.PermissionModule.HEALTH)
DIRECTORY_WRITE = verify_module_permission(models.PermissionModule.HEALTH, write=True)


def _doctor_response(row: models.Doctor) -> schemas.DoctorResponse:
    response = schemas.DoctorResponse.model_validate(row)
    response.hospital_name = row.hospital.name if row.hospital else None
    return response


def _hospital_in_family(ctx: FamilyContext, hospital_id: Optional[str]) -> Optional[models.Hospital]:
    if not hospital_id:
        return None
    hospital = (
        ctx.db.query(models.Hospital)
        .filter(models.Hospital.id == hospital_id, models.Hospital.family_id == ctx.family_id)
        .first()
    )
    if not hospital:
        raise HTTPException(status_code=422, detail="hospital_id does not belong to this family")
    return hospital


def _find(ctx: FamilyContext, model, row_id: str, label: str):
    row = ctx.db.query(model).filter(model.id == row_id, model.family_id == ctx.family_id).first()
    if not row:
        raise HTTPException(status_code=404, detail=f"{label} not found")
    return row


# ─── Hospitals ───────────────────────────────────────────────────

@router.get("/family/{family_id}/directory/hospitals", response_model=List[schemas.HospitalResponse])
def list_hospitals(
    specialty: Optional[str] = Query(default=None, max_length=100),
    emergency_only: bool = False,
    lat: Optional[float] = Query(default=None, ge=-90, le=90),
    lng: Optional[float] = Query(default=None, ge=-180, le=180),
    ctx: FamilyContext = Depends(DIRECTORY_READ),
):
    """Family hospital directory; pass `lat`/`lng` to sort nearest-first with distances."""
    query = ctx.db.query(models.Hospital).filter(models.Hospital.family_id == ctx.family_id)
    if emergency_only:
        query = query.filter(models.Hospital.has_emergency == True)  # noqa: E712
    rows = query.order_by(models.Hospital.name.asc()).all()
    if specialty:
        wanted = specialty.strip().lower()
        rows = [r for r in rows if any(wanted in str(s).lower() for s in (r.specialties or []))]

    results = []
    for row in rows:
        item = schemas.HospitalResponse.model_validate(row)
        if lat is not None and lng is not None and row.latitude is not None and row.longitude is not None:
            item.distance_km = round(geo.haversine_m(lat, lng, row.latitude, row.longitude) / 1000, 2)
        results.append(item)
    if lat is not None and lng is not None:
        results.sort(key=lambda r: (r.distance_km is None, r.distance_km or 0.0))
    return results


@router.post("/family/{family_id}/directory/hospitals", response_model=schemas.HospitalResponse, status_code=201)
def create_hospital(req: schemas.HospitalCreate, ctx: FamilyContext = Depends(DIRECTORY_WRITE)):
    if (req.latitude is None) != (req.longitude is None):
        raise HTTPException(status_code=422, detail="latitude and longitude must be provided together")
    row = models.Hospital(family_id=ctx.family_id, **req.model_dump(), )
    row.name = req.name.strip()
    ctx.db.add(row)
    ctx.db.commit()
    ctx.db.refresh(row)
    events.publish(ctx.family_id, events.DIRECTORY_CHANGED, {"kind": "hospital", "id": row.id})
    return schemas.HospitalResponse.model_validate(row)


@router.put("/family/{family_id}/directory/hospitals/{hospital_id}", response_model=schemas.HospitalResponse)
def update_hospital(hospital_id: str, req: schemas.HospitalCreate, ctx: FamilyContext = Depends(DIRECTORY_WRITE)):
    if (req.latitude is None) != (req.longitude is None):
        raise HTTPException(status_code=422, detail="latitude and longitude must be provided together")
    row = _find(ctx, models.Hospital, hospital_id, "Hospital")
    for key, value in req.model_dump().items():
        setattr(row, key, value)
    row.name = req.name.strip()
    ctx.db.commit()
    ctx.db.refresh(row)
    events.publish(ctx.family_id, events.DIRECTORY_CHANGED, {"kind": "hospital", "id": row.id})
    return schemas.HospitalResponse.model_validate(row)


@router.delete("/family/{family_id}/directory/hospitals/{hospital_id}", status_code=204)
def delete_hospital(hospital_id: str, ctx: FamilyContext = Depends(DIRECTORY_WRITE)):
    row = _find(ctx, models.Hospital, hospital_id, "Hospital")
    ctx.db.query(models.Doctor).filter(models.Doctor.hospital_id == row.id).update({"hospital_id": None})
    ctx.db.delete(row)
    ctx.db.commit()
    events.publish(ctx.family_id, events.DIRECTORY_CHANGED, {"kind": "hospital", "id": hospital_id})


# ─── Doctors ─────────────────────────────────────────────────────

@router.get("/family/{family_id}/directory/doctors", response_model=List[schemas.DoctorResponse])
def list_doctors(
    specialty: Optional[str] = Query(default=None, max_length=100),
    hospital_id: Optional[str] = None,
    ctx: FamilyContext = Depends(DIRECTORY_READ),
):
    query = ctx.db.query(models.Doctor).filter(models.Doctor.family_id == ctx.family_id)
    if specialty:
        query = query.filter(models.Doctor.specialty.ilike(f"%{specialty.strip()}%"))
    if hospital_id:
        query = query.filter(models.Doctor.hospital_id == hospital_id)
    return [_doctor_response(r) for r in query.order_by(models.Doctor.name.asc()).all()]


@router.post("/family/{family_id}/directory/doctors", response_model=schemas.DoctorResponse, status_code=201)
def create_doctor(req: schemas.DoctorCreate, ctx: FamilyContext = Depends(DIRECTORY_WRITE)):
    _hospital_in_family(ctx, req.hospital_id)
    row = models.Doctor(family_id=ctx.family_id, **req.model_dump())
    row.name = req.name.strip()
    ctx.db.add(row)
    ctx.db.commit()
    ctx.db.refresh(row)
    events.publish(ctx.family_id, events.DIRECTORY_CHANGED, {"kind": "doctor", "id": row.id})
    return _doctor_response(row)


@router.put("/family/{family_id}/directory/doctors/{doctor_id}", response_model=schemas.DoctorResponse)
def update_doctor(doctor_id: str, req: schemas.DoctorCreate, ctx: FamilyContext = Depends(DIRECTORY_WRITE)):
    _hospital_in_family(ctx, req.hospital_id)
    row = _find(ctx, models.Doctor, doctor_id, "Doctor")
    for key, value in req.model_dump().items():
        setattr(row, key, value)
    row.name = req.name.strip()
    ctx.db.commit()
    ctx.db.refresh(row)
    events.publish(ctx.family_id, events.DIRECTORY_CHANGED, {"kind": "doctor", "id": row.id})
    return _doctor_response(row)


@router.delete("/family/{family_id}/directory/doctors/{doctor_id}", status_code=204)
def delete_doctor(doctor_id: str, ctx: FamilyContext = Depends(DIRECTORY_WRITE)):
    row = _find(ctx, models.Doctor, doctor_id, "Doctor")
    ctx.db.delete(row)
    ctx.db.commit()
    events.publish(ctx.family_id, events.DIRECTORY_CHANGED, {"kind": "doctor", "id": doctor_id})
