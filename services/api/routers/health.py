import datetime
from typing import List

from fastapi import APIRouter, Depends, HTTPException

import domain
import models
import schemas
from deps import FamilyContext, verify_module_permission
from timeutil import (
    LOCAL_TZ,
    local_day_bounds_utc,
    local_to_utc_naive,
    medication_times,
    to_local,
    utcnow,
)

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
    )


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
    now = utcnow()
    start, end = local_day_bounds_utc(now)
    local_date = to_local(now).date()
    meds = (
        ctx.db.query(models.Medication)
        .filter(models.Medication.family_id == ctx.family_id, models.Medication.is_active == True)  # noqa: E712
        .all()
    )
    events = (
        ctx.db.query(models.MedicationEvent)
        .filter(
            models.MedicationEvent.family_id == ctx.family_id,
            models.MedicationEvent.scheduled_time >= start,
            models.MedicationEvent.scheduled_time < end,
        )
        .all()
    )
    slots: List[schemas.DoseSlotResponse] = []
    for med in meds:
        for hhmm in medication_times(med.reminder_times, med.schedule):
            hour, minute = (int(x) for x in hhmm.split(":"))
            when = local_to_utc_naive(datetime.datetime(local_date.year, local_date.month, local_date.day, hour, minute, tzinfo=LOCAL_TZ))
            match = next(
                (
                    e
                    for e in events
                    if e.medication_id == med.id and abs((e.scheduled_time - when).total_seconds()) < 90 * 60
                ),
                None,
            )
            if match:
                status = match.status
            else:
                status = "UPCOMING" if when > now else "DUE"
            slots.append(
                schemas.DoseSlotResponse(
                    medication_id=med.id,
                    medication_name=med.name,
                    dosage=med.dosage,
                    time_local=hhmm,
                    scheduled_time=when,
                    status=status,
                    event_id=match.id if match else None,
                )
            )
    slots.sort(key=lambda s: s.time_local)
    return slots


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
    return domain.record_dose(ctx.db, ctx.family_id, med, action.action, ctx.user_id, notes=action.notes)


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
    domain.update_appointment_status(ctx.db, ctx.family_id, appt, req.status, ctx.user_id)
    return {"message": "Status updated successfully", "status": appt.status}
