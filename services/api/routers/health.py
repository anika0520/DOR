from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query

import domain
import activity
import models
import schemas
from deps import FamilyContext, verify_module_permission
from timeutil import format_local, utcnow

router = APIRouter(tags=["health"])

MEDS_READ = verify_module_permission(models.PermissionModule.MEDICATIONS)
MEDS_WRITE = verify_module_permission(models.PermissionModule.MEDICATIONS, write=True)
HEALTH_READ = verify_module_permission(models.PermissionModule.HEALTH)
HEALTH_WRITE = verify_module_permission(models.PermissionModule.HEALTH, write=True)


# ─── Medications ─────────────────────────────────────────────────

@router.get("/family/{family_id}/medications", response_model=List[schemas.MedicationResponse])
def get_medications(ctx: FamilyContext = Depends(MEDS_READ)):
    return (
        ctx.db.query(models.Medication)
        .filter(models.Medication.family_id == ctx.family_id)
        .order_by(models.Medication.created_at.desc())
        .all()
    )


@router.post("/family/{family_id}/medications", response_model=schemas.MedicationResponse)
def create_medication(req: schemas.MedicationCreateRequest, ctx: FamilyContext = Depends(MEDS_WRITE)):
    return domain.create_medication(
        ctx.db,
        ctx.family_id,
        req.name.strip(),
        req.dosage.strip(),
        req.schedule.strip(),
        stock=req.stock,
        reminder_times=req.reminder_times,
        actor_id=ctx.user_id,
        instructions=req.instructions,
        prescribed_by=req.prescribed_by,
    )


@router.patch("/family/{family_id}/medications/{medication_id}", response_model=schemas.MedicationResponse)
def update_medication(medication_id: str, req: schemas.MedicationUpdateRequest, ctx: FamilyContext = Depends(MEDS_WRITE)):
    med = (
        ctx.db.query(models.Medication)
        .filter(models.Medication.id == medication_id, models.Medication.family_id == ctx.family_id)
        .first()
    )
    if not med:
        raise HTTPException(status_code=404, detail="Medication not found")
    changes = req.model_dump(exclude_unset=True)
    for key in ("name", "dosage", "schedule", "reminder_times"):
        if isinstance(changes.get(key), str):
            changes[key] = changes[key].strip()
    return domain.update_medication(ctx.db, med, changes, ctx.user_id)


@router.get("/family/{family_id}/medications/adherence", response_model=schemas.AdherenceResponse)
def medication_adherence(days: int = Query(7, ge=1, le=60), ctx: FamilyContext = Depends(MEDS_READ)):
    return domain.adherence_history(ctx.db, ctx.family_id, days)


@router.get("/family/{family_id}/medications/events", response_model=List[schemas.MedicationEventResponse])
def get_medication_events(ctx: FamilyContext = Depends(MEDS_READ)):
    return (
        ctx.db.query(models.MedicationEvent)
        .filter(models.MedicationEvent.family_id == ctx.family_id)
        .order_by(models.MedicationEvent.scheduled_time.desc())
        .limit(20)
        .all()
    )


@router.get("/family/{family_id}/medications/schedule", response_model=List[schemas.DoseSlotResponse])
def todays_schedule(ctx: FamilyContext = Depends(MEDS_READ)):
    """Every dose due today (local day) with its live status."""
    return domain.todays_dose_slots(ctx.db, ctx.family_id)


@router.post("/family/{family_id}/medications/{medication_id}/log")
def log_medication_dose(
    medication_id: str,
    action: schemas.MedicationEventAction,
    ctx: FamilyContext = Depends(MEDS_WRITE),
):
    med = (
        ctx.db.query(models.Medication)
        .filter(models.Medication.id == medication_id, models.Medication.family_id == ctx.family_id)
        .first()
    )
    if not med:
        raise HTTPException(status_code=404, detail="Medication not found")
    result = domain.record_dose(
        ctx.db, ctx.family_id, med, action.action, ctx.user_id, notes=action.notes, slot_time=action.slot_time
    )
    activity.touch(ctx.db, ctx.family_id, ctx.user, "Logged a medicine")
    return result


# ─── Appointments ────────────────────────────────────────────────

@router.get("/family/{family_id}/appointments", response_model=List[schemas.AppointmentResponse])
def get_appointments(ctx: FamilyContext = Depends(HEALTH_READ)):
    return (
        ctx.db.query(models.Appointment)
        .filter(models.Appointment.family_id == ctx.family_id)
        .order_by(models.Appointment.date.asc())
        .all()
    )


@router.post("/family/{family_id}/appointments", response_model=schemas.AppointmentResponse)
def create_appointment(req: schemas.AppointmentCreateRequest, ctx: FamilyContext = Depends(HEALTH_WRITE)):
    return domain.create_appointment(
        ctx.db,
        ctx.family_id,
        req.doctor_name.strip(),
        req.date,
        specialty=req.specialty,
        location=req.location,
        notes=req.notes,
        actor_id=ctx.user_id,
        transport_required=req.transport_required,
    )


def _get_appointment(ctx: FamilyContext, appointment_id: str) -> models.Appointment:
    appt = (
        ctx.db.query(models.Appointment)
        .filter(models.Appointment.id == appointment_id, models.Appointment.family_id == ctx.family_id)
        .first()
    )
    if not appt:
        raise HTTPException(status_code=404, detail="Appointment not found")
    return appt


@router.patch("/family/{family_id}/appointments/{appointment_id}", response_model=schemas.AppointmentResponse)
def edit_appointment(appointment_id: str, req: schemas.AppointmentUpdateRequest, ctx: FamilyContext = Depends(HEALTH_WRITE)):
    appt = _get_appointment(ctx, appointment_id)
    if appt.status in (models.AppointmentStatus.COMPLETED.value, models.AppointmentStatus.CANCELLED.value):
        raise HTTPException(status_code=409, detail="Finished appointments cannot be edited")
    return domain.update_appointment(ctx.db, appt, req.model_dump(exclude_unset=True), ctx.user_id)


@router.post("/family/{family_id}/appointments/{appointment_id}/follow-up", response_model=schemas.AppointmentResponse, status_code=201)
def schedule_follow_up(appointment_id: str, req: schemas.FollowUpRequest, ctx: FamilyContext = Depends(HEALTH_WRITE)):
    original = _get_appointment(ctx, appointment_id)
    if req.date <= utcnow():
        raise HTTPException(status_code=422, detail="Follow-up must be in the future")
    return domain.create_appointment(
        ctx.db,
        ctx.family_id,
        original.doctor_name,
        req.date,
        specialty=original.specialty,
        location=original.location,
        notes=req.notes or f"Follow-up of {format_local(original.date, '%d %b')} visit",
        actor_id=ctx.user_id,
        transport_required=req.transport_required,
        follow_up_of_id=original.id,
    )


@router.patch("/family/{family_id}/appointments/{appointment_id}/status")
def update_appointment_status(
    appointment_id: str,
    req: schemas.UpdateAppointmentStatus,
    ctx: FamilyContext = Depends(HEALTH_WRITE),
):
    appt = (
        ctx.db.query(models.Appointment)
        .filter(models.Appointment.id == appointment_id, models.Appointment.family_id == ctx.family_id)
        .first()
    )
    if not appt:
        raise HTTPException(status_code=404, detail="Appointment not found")
    domain.update_appointment_status(ctx.db, ctx.family_id, appt, req.status, ctx.user_id, req.outcome_notes)
    return {"message": "Status updated successfully", "status": appt.status}
