"""Vitals, the parent's soft "active today" signal, and the parent's own location-sharing switch."""
import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.exc import IntegrityError

import activity
import events
import models
import schemas
import vitals
from deps import FamilyContext, family_ctx, has_module_access, verify_module_permission
from notifications.service import family_user_ids, notify_users
from timeline import add_timeline_event
from timeutil import utcnow

router = APIRouter(tags=["wellbeing"])

HEALTH_READ = verify_module_permission(models.PermissionModule.HEALTH)
HEALTH_WRITE = verify_module_permission(models.PermissionModule.HEALTH, write=True)


def _health_viewers(ctx: FamilyContext) -> List[str]:
    """Children who can see health details; a paused HEALTH share means no vitals alerts either."""
    out = []
    for uid in family_user_ids(ctx.db, ctx.family_id, role=models.UserRole.CHILD.value, exclude=[ctx.user_id] if ctx.user_id else []):
        member = ctx.db.query(models.User).filter(models.User.id == uid).first()
        if member and has_module_access(ctx.db, ctx.family_id, member, models.PermissionModule.HEALTH):
            out.append(uid)
    return out


def _vital_response(r: models.VitalReading) -> schemas.VitalResponse:
    out = schemas.VitalResponse.model_validate(r)
    out.flag = vitals.is_out_of_range(r)
    out.label = vitals.label(r)
    return out


@router.get("/family/{family_id}/vitals", response_model=List[schemas.VitalResponse])
def list_vitals(
    kind: Optional[str] = Query(default=None, pattern=r"^(BLOOD_PRESSURE|BLOOD_SUGAR|WEIGHT)$"),
    days: int = Query(30, ge=1, le=365),
    ctx: FamilyContext = Depends(HEALTH_READ),
):
    query = ctx.db.query(models.VitalReading).filter(
        models.VitalReading.family_id == ctx.family_id,
        models.VitalReading.measured_at >= utcnow() - datetime.timedelta(days=days),
    )
    if kind:
        query = query.filter(models.VitalReading.kind == kind)
    return [_vital_response(r) for r in query.order_by(models.VitalReading.measured_at.desc()).limit(500).all()]


@router.get("/family/{family_id}/vitals/summary")
def vitals_summary(ctx: FamilyContext = Depends(HEALTH_READ)):
    return vitals.summarise(ctx.db, ctx.family_id)


@router.post("/family/{family_id}/vitals", response_model=schemas.VitalResponse, status_code=201)
def log_vital(req: schemas.VitalCreate, ctx: FamilyContext = Depends(HEALTH_WRITE)):
    if req.client_id:
        existing = ctx.db.query(models.VitalReading).filter(models.VitalReading.client_id == req.client_id).first()
        if existing:
            if existing.family_id != ctx.family_id:
                raise HTTPException(status_code=409, detail="Duplicate reading id")
            return _vital_response(existing)
    measured = req.measured_at or utcnow()
    if measured > utcnow() + datetime.timedelta(minutes=5):
        raise HTTPException(status_code=422, detail="The reading time can't be in the future")
    row = models.VitalReading(
        family_id=ctx.family_id,
        kind=req.kind,
        systolic=req.systolic,
        diastolic=req.diastolic,
        pulse=req.pulse,
        value=req.value,
        context=req.context,
        note=(req.note or "").strip() or None,
        measured_at=measured,
        recorded_by=ctx.user_id,
        client_id=req.client_id,
    )
    ctx.db.add(row)
    try:
        ctx.db.commit()
    except IntegrityError:
        ctx.db.rollback()
        existing = ctx.db.query(models.VitalReading).filter(models.VitalReading.client_id == req.client_id).first()
        return _vital_response(existing)
    ctx.db.refresh(row)
    flag = vitals.is_out_of_range(row)
    who = ctx.user.name.split()[0] if ctx.user else "Family"
    add_timeline_event(
        ctx.db, ctx.family_id, "HEALTH", f"{vitals.label(row)} logged", f"by {who}" + (f" · reads {flag.lower()}" if flag else ""),
        "IMPORTANT" if flag else "INFO", ctx.user_id,
    )
    activity.touch(ctx.db, ctx.family_id, ctx.user, f"Logged {vitals.label(row)}")
    # Repeated out-of-range readings this week: let the children know, gently and once per reading.
    summary = vitals.summarise(ctx.db, ctx.family_id)
    alert = next((a for a in summary["alerts"] if a["kind"] == row.kind and a["severity"] == "IMPORTANT"), None)
    if flag and alert:
        notify_users(
            ctx.db,
            ctx.family_id,
            _health_viewers(ctx),
            kind="VITALS",
            title=alert["text"],
            body=f"Latest: {vitals.label(row)}. Worth a call, and a word with the doctor if it continues.",
            severity="IMPORTANT",
            push=True,
        )
    events.publish(ctx.family_id, events.VITALS_LOGGED, {"kind": row.kind})
    return _vital_response(row)


@router.delete("/family/{family_id}/vitals/{vital_id}", status_code=204)
def delete_vital(vital_id: str, ctx: FamilyContext = Depends(HEALTH_WRITE)):
    row = (
        ctx.db.query(models.VitalReading)
        .filter(models.VitalReading.id == vital_id, models.VitalReading.family_id == ctx.family_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Reading not found")
    if ctx.user and ctx.user.role != models.UserRole.PARENT.value and row.recorded_by != ctx.user.id:
        raise HTTPException(status_code=403, detail="Only a parent or the person who logged it can delete this reading")
    ctx.db.delete(row)
    ctx.db.commit()
    events.publish(ctx.family_id, events.VITALS_LOGGED, {"deleted": vital_id})
    return Response(status_code=204)


# ─── Soft activity signal ────────────────────────────────────────

@router.post("/family/{family_id}/presence/heartbeat", status_code=204)
def heartbeat(ctx: FamilyContext = Depends(family_ctx)):
    """Called when a parent opens DOR. Children see "Active today", never where or how long."""
    activity.touch(ctx.db, ctx.family_id, ctx.user, "Opened DOR")
    return Response(status_code=204)


# ─── Parent's own location sharing switch ────────────────────────

@router.put("/family/{family_id}/location/sharing", response_model=schemas.LocationResponse)
def set_location_sharing(req: schemas.LocationSharingUpdate, ctx: FamilyContext = Depends(family_ctx)):
    from routers.location import _profile_for, _to_response  # local import to avoid a cycle

    if not ctx.user or ctx.user.role != models.UserRole.PARENT.value:
        raise HTTPException(status_code=403, detail="Only a parent can turn their own location sharing on or off")
    profile = _profile_for(ctx.db, ctx.family_id, ctx.user, create=True)
    profile.share_location = req.enabled
    if not req.enabled:  # stop showing a last-known position the parent no longer wants shared
        profile.current_lat = None
        profile.current_lng = None
        profile.accuracy_m = None
        profile.last_location_updated = None
        profile.last_geofence_state = None
    ctx.db.add(
        models.AuditLog(
            family_id=ctx.family_id,
            actor_id=ctx.user.id,
            action="LOCATION_SHARING_ON" if req.enabled else "LOCATION_SHARING_OFF",
            detail="Parent changed location sharing",
        )
    )
    ctx.db.commit()
    ctx.db.refresh(profile)
    events.publish(ctx.family_id, events.LOCATION_UPDATED, {"parent_id": ctx.user.id, "sharing": req.enabled})
    return _to_response(ctx.user, profile)
