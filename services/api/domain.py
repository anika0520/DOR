"""Core family workflows shared by REST routes, the AI companion tools and background jobs.

Every state change writes a timeline entry, publishes a realtime event and, where a person
genuinely needs to know, creates an in-app/push notification.
"""
import datetime
import logging
import random
import string
from typing import Dict, List, Optional

from sqlalchemy.orm import Session

import events
import models
import schemas
from notifications.escalation import dispatch_sos_alert
from notifications.service import family_user_ids, notify_users
from runtime import dispatch_background
from timeline import add_timeline_event
from timeutil import (
    LOCAL_TZ,
    format_local,
    local_date_str,
    local_day_bounds_utc,
    local_to_utc_naive,
    medication_times,
    to_local,
    utcnow,
)

logger = logging.getLogger("dor.domain")

LOW_STOCK_THRESHOLD = 10
UNCONFIRMED_IS_MISSED_AFTER = datetime.timedelta(hours=3)  # mirrors jobs.AUTO_MISS_AFTER_MINUTES


def generate_invite_code() -> str:
    return "DOR-" + "".join(random.SystemRandom().choices(string.ascii_uppercase + string.digits, k=6))


def doctor_display(name: str) -> str:
    return name if name.lower().startswith("dr") else f"Dr. {name}"


def family_parents(db: Session, family_id: str) -> List[models.User]:
    return (
        db.query(models.User)
        .join(models.FamilyMember, models.FamilyMember.user_id == models.User.id)
        .filter(models.FamilyMember.family_id == family_id, models.User.role == models.UserRole.PARENT.value)
        .order_by(models.FamilyMember.joined_at.asc())
        .all()
    )


def last_known_position(db: Session, family_id: str, user_id: Optional[str]):
    """Latest GPS fix for the triggering parent (or any parent in the family), used when an SOS carries no coordinates."""
    query = db.query(models.ParentProfile).filter(
        models.ParentProfile.family_id == family_id, models.ParentProfile.current_lat.isnot(None)
    )
    profile = query.filter(models.ParentProfile.user_id == user_id).first() if user_id else None
    profile = profile or query.order_by(models.ParentProfile.last_location_updated.desc()).first()
    return (profile.current_lat, profile.current_lng) if profile else (None, None)


def parent_label(db: Session, family_id: str) -> str:
    parents = family_parents(db, family_id)
    return parents[0].name.split()[0] if parents else "your parent"


# ─── Medications ─────────────────────────────────────────────────

def create_medication(
    db: Session,
    family_id: str,
    name: str,
    dosage: str,
    schedule: str,
    stock: int = 30,
    reminder_times: Optional[str] = None,
    actor_id: Optional[str] = None,
    source_document_id: Optional[str] = None,
    instructions: Optional[str] = None,
    prescribed_by: Optional[str] = None,
) -> models.Medication:
    med = models.Medication(
        instructions=instructions,
        prescribed_by=prescribed_by,
        family_id=family_id,
        name=name,
        dosage=dosage,
        schedule=schedule,
        stock=stock,
        reminder_times=reminder_times,
        is_active=True,
        source_document_id=source_document_id,
    )
    db.add(med)
    db.commit()
    db.refresh(med)
    add_timeline_event(
        db,
        family_id,
        "MEDICATION",
        f"New prescription added: {med.name}",
        f"Dosage: {med.dosage} \u2022 Schedule: {med.schedule}",
        "INFO",
        actor_id,
    )
    events.publish(family_id, events.MEDICATION_CREATED, {"medication_id": med.id, "name": med.name})
    return med


_MED_FIELD_LABEL = {
    "name": "name",
    "dosage": "dosage",
    "schedule": "schedule",
    "reminder_times": "reminder times",
    "stock": "stock",
    "instructions": "instructions",
    "prescribed_by": "prescriber",
}


def update_medication(db: Session, med: models.Medication, changes: Dict, actor_id: Optional[str]) -> models.Medication:
    """Apply a human edit; every change is written to the family timeline as an audit trail."""
    diffs = []
    for field, label in _MED_FIELD_LABEL.items():
        if field in changes and changes[field] is not None and getattr(med, field) != changes[field]:
            diffs.append(f"{label}: {getattr(med, field) or '-'} → {changes[field]}")
            setattr(med, field, changes[field])
    status_change = None
    if changes.get("is_active") is not None and changes["is_active"] != med.is_active:
        med.is_active = changes["is_active"]
        status_change = "resumed" if med.is_active else "stopped"
    if not diffs and not status_change:
        return med
    db.commit()
    db.refresh(med)
    title = f"Medication {status_change}: {med.name}" if status_change else f"Medication updated: {med.name}"
    add_timeline_event(db, med.family_id, "MEDICATION", title, "; ".join(diffs) or None, "IMPORTANT", actor_id)
    db.add(
        models.AuditLog(
            family_id=med.family_id,
            actor_id=actor_id,
            action="MEDICATION_UPDATED",
            detail=f"{med.id}: " + ("; ".join(diffs) or status_change or ""),
        )
    )
    db.commit()
    events.publish(med.family_id, events.MEDICATION_CREATED, {"medication_id": med.id, "name": med.name, "updated": True})
    return med


def adherence_history(db: Session, family_id: str, days: int = 7, now: Optional[datetime.datetime] = None) -> Dict:
    now = now or utcnow()
    rows = []
    for offset in range(days - 1, -1, -1):
        day_now = now - datetime.timedelta(days=offset)
        rows.append(adherence_for_day(db, family_id, day_now, include_pending=offset > 0))
    taken = sum(r["taken"] for r in rows)
    missed = sum(r["missed"] for r in rows)
    skipped = sum(r["skipped"] for r in rows)
    total = taken + missed + skipped
    streak = 0
    for r in reversed(rows[:-1] if rows else []):
        if r["total"] and r["missed"] == 0:
            streak += 1
        else:
            break
    return {
        "days": rows,
        "overall_pct": round(100.0 * taken / total, 1) if total else None,
        "taken": taken,
        "missed": missed,
        "skipped": skipped,
        "streak_days": streak,
    }


def _pending_event_for(db: Session, med: models.Medication, now: datetime.datetime) -> Optional[models.MedicationEvent]:
    start, end = local_day_bounds_utc(now)
    return (
        db.query(models.MedicationEvent)
        .filter(
            models.MedicationEvent.medication_id == med.id,
            models.MedicationEvent.status == models.MedicationEventStatus.SCHEDULED.value,
            models.MedicationEvent.scheduled_time >= start,
            models.MedicationEvent.scheduled_time < end,
            models.MedicationEvent.scheduled_time <= now + datetime.timedelta(hours=2),
        )
        .order_by(models.MedicationEvent.scheduled_time.asc())
        .first()
    )


def record_dose(
    db: Session,
    family_id: str,
    med: models.Medication,
    action: str,
    actor_id: Optional[str] = None,
    notes: Optional[str] = None,
    source: str = "app",
    slot_time: Optional[datetime.datetime] = None,
) -> Dict:
    """Record TAKEN / MISSED / SKIPPED for a medication.

    With `slot_time` the specific scheduled dose is updated (idempotent for repeated taps); otherwise the
    nearest pending dose today is reconciled. Confirming a dose that already alerted the family closes
    the loop by telling them it was resolved.
    """
    now = utcnow()
    stock_before = med.stock or 0

    event = None
    if slot_time is not None:
        event = (
            db.query(models.MedicationEvent)
            .filter(
                models.MedicationEvent.medication_id == med.id,
                models.MedicationEvent.scheduled_time >= slot_time - datetime.timedelta(minutes=90),
                models.MedicationEvent.scheduled_time <= slot_time + datetime.timedelta(minutes=90),
            )
            .order_by(models.MedicationEvent.scheduled_time.asc())
            .first()
        )
        if event and event.status == action:
            return {
                "message": f"Dose already recorded as {action}",
                "medication_id": med.id,
                "remaining_stock": med.stock,
                "status": action,
                "event_id": event.id,
                "duplicate": True,
            }
    else:
        event = _pending_event_for(db, med, now)

    previous_status = event.status if event else None
    was_escalated = bool(event and event.child_alerted_at)
    if action == "TAKEN" and previous_status != "TAKEN" and med.stock and med.stock > 0:
        med.stock -= 1
    if previous_status == "TAKEN" and action != "TAKEN":
        med.stock = (med.stock or 0) + 1

    if event:
        event.status = action
        event.actioned_at = now
        event.actioned_by = actor_id
    else:
        event = models.MedicationEvent(
            medication_id=med.id,
            family_id=family_id,
            scheduled_time=slot_time or now,
            status=action,
            actioned_at=now,
            actioned_by=actor_id,
        )
        db.add(event)

    desc = f"{med.dosage} recorded as {action}"
    if source != "app":
        desc += f" via {source}"
    if notes:
        desc += f" ({notes})"
    db.commit()

    add_timeline_event(
        db,
        family_id,
        "MEDICATION",
        f"Medication {action.capitalize()}: {med.name}",
        desc,
        "CRITICAL" if action == "MISSED" else "INFO",
        actor_id,
    )

    event_type = {
        "TAKEN": events.MEDICATION_TAKEN,
        "MISSED": events.MEDICATION_MISSED,
        "SKIPPED": events.MEDICATION_SKIPPED,
    }[action]
    events.publish(
        family_id,
        event_type,
        {"medication_id": med.id, "name": med.name, "status": action, "remaining_stock": med.stock},
    )

    children = family_user_ids(db, family_id, role=models.UserRole.CHILD.value, exclude=[actor_id] if actor_id else [])
    if action == "MISSED":
        notify_users(
            db,
            family_id,
            children,
            kind="MISSED_DOSE",
            title=f"Missed dose: {med.name}",
            body=f"{parent_label(db, family_id)} has not taken {med.name} ({med.dosage}).",
            severity="IMPORTANT",
            high_priority=True,
        )
    if action == "TAKEN" and (was_escalated or previous_status == "MISSED"):
        late_by = int((now - event.scheduled_time).total_seconds() // 60)
        notify_users(
            db,
            family_id,
            children,
            kind="MISSED_DOSE_RESOLVED",
            title=f"Resolved: {med.name} taken",
            body=f"{parent_label(db, family_id)} confirmed the {format_local(event.scheduled_time)} dose"
            + (f", {late_by} min late." if late_by > 0 else "."),
            severity="INFO",
        )
    if action == "TAKEN" and stock_before > LOW_STOCK_THRESHOLD >= (med.stock or 0):
        notify_users(
            db,
            family_id,
            children,
            kind="REFILL",
            title=f"Refill needed: {med.name}",
            body=f"Only {med.stock} tablets left.",
            severity="IMPORTANT",
        )

    return {
        "message": f"Dose recorded as {action}",
        "medication_id": med.id,
        "remaining_stock": med.stock,
        "status": action,
        "event_id": event.id,
        "duplicate": False,
    }


def todays_dose_slots(db: Session, family_id: str, now: Optional[datetime.datetime] = None) -> List[schemas.DoseSlotResponse]:
    """Every dose due on the local day with its live status (TAKEN/MISSED/SKIPPED/SCHEDULED/DUE/UPCOMING)."""
    now = now or utcnow()
    start, end = local_day_bounds_utc(now)
    local_date = to_local(now).date()
    meds = (
        db.query(models.Medication)
        .filter(models.Medication.family_id == family_id, models.Medication.is_active == True)  # noqa: E712
        .all()
    )
    day_events = (
        db.query(models.MedicationEvent)
        .filter(
            models.MedicationEvent.family_id == family_id,
            models.MedicationEvent.scheduled_time >= start,
            models.MedicationEvent.scheduled_time < end,
        )
        .all()
    )
    used = set()
    slots: List[schemas.DoseSlotResponse] = []
    for med in meds:
        for hhmm in medication_times(med.reminder_times, med.schedule):
            hour, minute = (int(x) for x in hhmm.split(":"))
            when = local_to_utc_naive(datetime.datetime(local_date.year, local_date.month, local_date.day, hour, minute, tzinfo=LOCAL_TZ))
            match = next(
                (
                    e
                    for e in day_events
                    if e.id not in used and e.medication_id == med.id and abs((e.scheduled_time - when).total_seconds()) < 90 * 60
                ),
                None,
            )
            if match:
                used.add(match.id)
                status = match.status
            else:
                status = models.MedicationEventStatus.SCHEDULED.value
            if status == models.MedicationEventStatus.SCHEDULED.value:
                if when > now:
                    status = "UPCOMING"
                elif now - when >= UNCONFIRMED_IS_MISSED_AFTER:
                    status = "MISSED"
                else:
                    status = "DUE"
            slots.append(
                schemas.DoseSlotResponse(
                    medication_id=med.id,
                    medication_name=med.name,
                    dosage=med.dosage,
                    time_local=hhmm,
                    scheduled_time=when,
                    status=status,
                    event_id=match.id if match else None,
                    actioned_at=match.actioned_at if match else None,
                    instructions=med.instructions or med.schedule,
                )
            )
    slots.sort(key=lambda s: s.time_local)
    return slots


# ─── Appointments ────────────────────────────────────────────────

def create_appointment(
    db: Session,
    family_id: str,
    doctor_name: str,
    date: datetime.datetime,
    specialty: Optional[str] = None,
    location: Optional[str] = None,
    notes: Optional[str] = None,
    actor_id: Optional[str] = None,
    transport_required: bool = False,
    follow_up_of_id: Optional[str] = None,
) -> models.Appointment:
    appt = models.Appointment(
        family_id=family_id,
        doctor_name=doctor_name,
        specialty=specialty,
        date=date,
        location=location,
        notes=notes,
        transport_required=transport_required,
        follow_up_of_id=follow_up_of_id,
        status=models.AppointmentStatus.UPCOMING.value,
    )
    db.add(appt)
    db.commit()
    db.refresh(appt)
    if transport_required:
        request_transport_for(db, appt, actor_id)

    add_timeline_event(
        db,
        family_id,
        "REMINDER",
        f"Doctor Appointment Scheduled: {doctor_display(doctor_name)}",
        f"{specialty or 'Consultation'} on {format_local(date, '%b %d at %I:%M %p')} \u2022 {location or 'Clinic'}",
        "INFO",
        actor_id,
    )
    events.publish(family_id, events.APPOINTMENT_CHANGED, {"appointment_id": appt.id, "status": appt.status})
    return appt


def request_transport_for(db: Session, appt: models.Appointment, actor_id: Optional[str]) -> models.ServiceRequest:
    """Open a transport request tied to an appointment (idempotent per appointment)."""
    from routers.concierge import create_service_request_record  # local import avoids a cycle

    marker = f"appointment:{appt.id}"
    existing = (
        db.query(models.ServiceRequest)
        .filter(
            models.ServiceRequest.family_id == appt.family_id,
            models.ServiceRequest.service_type == models.ServiceType.TRANSPORT.value,
            models.ServiceRequest.status_note == marker,
        )
        .first()
    )
    if existing:
        return existing
    pickup = appt.date - datetime.timedelta(minutes=60)
    row = create_service_request_record(
        db,
        appt.family_id,
        actor_id,
        models.ServiceType.TRANSPORT.value,
        title=f"Ride to {doctor_display(appt.doctor_name)}",
        description=f"Hospital visit on {format_local(appt.date, '%a %d %b at %I:%M %p')} • {appt.location or 'Clinic'}",
        preferred_time=f"Pick up around {format_local(pickup)}",
        address=appt.location,
    )
    row.status_note = marker
    db.commit()
    return row


def update_appointment(db: Session, appt: models.Appointment, changes: Dict, actor_id: Optional[str]) -> models.Appointment:
    diffs = []
    for field in ("doctor_name", "specialty", "date", "location", "notes", "transport_required"):
        value = changes.get(field)
        if value is not None and getattr(appt, field) != value:
            shown = format_local(value, "%d %b %I:%M %p") if field == "date" else value
            diffs.append(f"{field.replace('_', ' ')} → {shown}")
            setattr(appt, field, value)
            if field == "date":
                appt.reminder_sent_at = None
    if not diffs:
        return appt
    db.commit()
    db.refresh(appt)
    add_timeline_event(db, appt.family_id, "REMINDER", f"Appointment updated: {doctor_display(appt.doctor_name)}", "; ".join(diffs), "INFO", actor_id)
    if changes.get("transport_required"):
        request_transport_for(db, appt, actor_id)
    events.publish(appt.family_id, events.APPOINTMENT_CHANGED, {"appointment_id": appt.id, "status": appt.status})
    return appt


_APPT_COPY = {
    "UPCOMING": "Appointment scheduled",
    "CONFIRMED": "Appointment confirmed",
    "IN_PROGRESS": "At the hospital",
    "COMPLETED": "Consultation completed",
    "CANCELLED": "Appointment cancelled",
}


def update_appointment_status(
    db: Session,
    family_id: str,
    appt: models.Appointment,
    new_status: str,
    actor_id: Optional[str] = None,
    outcome_notes: Optional[str] = None,
) -> models.Appointment:
    appt.status = new_status
    if outcome_notes:
        appt.outcome_notes = outcome_notes
    db.commit()
    add_timeline_event(
        db,
        family_id,
        "REMINDER",
        f"{_APPT_COPY.get(new_status, 'Appointment updated')}: {doctor_display(appt.doctor_name)}",
        outcome_notes or f"{format_local(appt.date, '%a %d %b, %I:%M %p')} • {appt.location or 'Clinic'}",
        "INFO",
        actor_id,
    )
    events.publish(family_id, events.APPOINTMENT_CHANGED, {"appointment_id": appt.id, "status": new_status})
    return appt


# ─── SOS ─────────────────────────────────────────────────────────

class SOSTransitionError(Exception):
    """Raised when an SOS action is not allowed from its current state (maps to HTTP 409)."""


SOS_DUPLICATE_WINDOW = datetime.timedelta(minutes=3)

_SOS_TRANSITIONS = {
    models.SOSStatus.ACTIVE.value: {"ACKNOWLEDGED", "RESPONDER_ASSIGNED", "IN_PROGRESS", "RESOLVED", "CANCELLED"},
    models.SOSStatus.ACKNOWLEDGED.value: {"RESPONDER_ASSIGNED", "IN_PROGRESS", "RESOLVED", "CANCELLED"},
    models.SOSStatus.RESPONDER_ASSIGNED.value: {"RESPONDER_ASSIGNED", "IN_PROGRESS", "RESOLVED", "CANCELLED"},
    models.SOSStatus.IN_PROGRESS.value: {"RESPONDER_ASSIGNED", "RESOLVED"},
}

SOS_STATUS_LABEL = {
    "ACTIVE": "Help requested",
    "ACKNOWLEDGED": "Family acknowledged",
    "RESPONDER_ASSIGNED": "Responder assigned",
    "IN_PROGRESS": "Help on the way",
    "RESOLVED": "Resolved",
    "CANCELLED": "Cancelled",
    "FALSE_ALARM": "Cancelled",
}


def _user_first_name(db: Session, user_id: Optional[str], fallback: str = "A family member") -> str:
    if not user_id:
        return fallback
    user = db.query(models.User).filter(models.User.id == user_id).first()
    return user.name.split()[0] if user else fallback


def log_sos_update(
    db: Session,
    alert: models.SOSAlert,
    kind: str,
    message: str,
    actor_id: Optional[str] = None,
    status: Optional[str] = None,
    commit: bool = True,
) -> models.SOSUpdate:
    row = models.SOSUpdate(
        alert_id=alert.id, family_id=alert.family_id, actor_id=actor_id, status=status, kind=kind, message=message
    )
    db.add(row)
    if commit:
        db.commit()
    return row


def _require_transition(alert: models.SOSAlert, target: str) -> None:
    allowed = _SOS_TRANSITIONS.get(alert.status, set())
    if target not in allowed:
        current = SOS_STATUS_LABEL.get(alert.status, alert.status).lower()
        raise SOSTransitionError(f"This alert is already {current}")


def _open_duplicate(db: Session, family_id: str, user_id: Optional[str], is_drill: bool) -> Optional[models.SOSAlert]:
    query = db.query(models.SOSAlert).filter(
        models.SOSAlert.family_id == family_id,
        models.SOSAlert.status.in_(models.SOS_OPEN_STATUSES),
        models.SOSAlert.is_drill == is_drill,
        models.SOSAlert.created_at >= utcnow() - SOS_DUPLICATE_WINDOW,
    )
    if user_id:
        query = query.filter(models.SOSAlert.triggered_by == user_id)
    return query.order_by(models.SOSAlert.created_at.desc()).first()


def _publish_sos(alert: models.SOSAlert, event_type: str, extra: Optional[Dict] = None) -> None:
    payload = {"alert_id": alert.id, "status": alert.status, "is_drill": bool(alert.is_drill)}
    payload.update(extra or {})
    events.publish(alert.family_id, event_type, payload)


def raise_sos(
    db: Session,
    family_id: str,
    user_id: Optional[str],
    note: Optional[str] = None,
    latitude: Optional[float] = None,
    longitude: Optional[float] = None,
    source: str = "DASHBOARD",
    category: str = models.SOSCategory.OTHER.value,
    is_drill: bool = False,
    share_location: bool = True,
) -> models.SOSAlert:
    """Create an SOS, or return the caller's still-open alert from the last few minutes (double taps, retries).

    The returned alert carries a transient `is_duplicate` attribute.
    """
    existing = _open_duplicate(db, family_id, user_id, is_drill)
    if existing:
        existing.is_duplicate = True
        if note and note != existing.note:
            log_sos_update(db, existing, "NOTE", note, user_id)
        return existing

    if share_location and latitude is None and longitude is None:
        latitude, longitude = last_known_position(db, family_id, user_id)
    if not share_location:
        latitude = longitude = None
    alert = models.SOSAlert(
        family_id=family_id,
        triggered_by=user_id,
        status=models.SOSStatus.ACTIVE.value,
        source=source,
        note=note,
        category=category or models.SOSCategory.OTHER.value,
        is_drill=is_drill,
        latitude=latitude,
        longitude=longitude,
        location_shared=latitude is not None and longitude is not None,
    )
    db.add(alert)
    db.commit()
    db.refresh(alert)
    alert.is_duplicate = False

    who = _user_first_name(db, user_id)
    kind_label = alert.category.replace("_", " ").title()
    prefix = "[Drill] " if is_drill else ""
    log_sos_update(
        db,
        alert,
        "STATUS",
        f"{prefix}{who} asked for help ({kind_label})." + ("" if alert.location_shared else " Location not shared."),
        user_id,
        alert.status,
    )
    add_timeline_event(
        db,
        family_id,
        "EMERGENCY",
        f"{prefix}SOS: {who} needs help",
        note or f"{kind_label} emergency. Family has been notified.",
        "IMPORTANT" if is_drill else "CRITICAL",
        user_id,
    )
    notify_users(
        db,
        family_id,
        family_user_ids(db, family_id, exclude=[user_id] if user_id else []),
        kind="SOS",
        title=f"{prefix}{who} triggered an SOS",
        body=note or ("This is a practice drill." if is_drill else "Immediate attention required."),
        severity="IMPORTANT" if is_drill else "CRITICAL",
        push=False,
    )
    _publish_sos(alert, events.SOS_TRIGGERED, {"latitude": latitude, "longitude": longitude, "source": source})
    if not is_drill:
        dispatch_background(dispatch_sos_alert, alert.id)
    else:
        log_sos_update(db, alert, "DELIVERY", "Drill: no SMS, WhatsApp or calls were sent outside DOR.")
    return alert


def acknowledge_sos(db: Session, alert: models.SOSAlert, user_id: Optional[str]) -> models.SOSAlert:
    if alert.status == models.SOSStatus.ACKNOWLEDGED.value:
        return alert
    _require_transition(alert, "ACKNOWLEDGED")
    alert.status = models.SOSStatus.ACKNOWLEDGED.value
    alert.acknowledged_by = user_id
    alert.acknowledged_at = utcnow()
    db.commit()
    who = _user_first_name(db, user_id)
    log_sos_update(db, alert, "STATUS", f"{who} acknowledged and is attending.", user_id, alert.status)
    add_timeline_event(db, alert.family_id, "EMERGENCY", f"{who} acknowledged the SOS", "A family member is attending to the alert.", "IMPORTANT", user_id)
    notify_users(
        db,
        alert.family_id,
        [alert.triggered_by] if alert.triggered_by and alert.triggered_by != user_id else [],
        kind="SOS",
        title=f"{who} has seen your SOS",
        body="Help is being arranged.",
        severity="IMPORTANT",
        high_priority=True,
    )
    _publish_sos(alert, events.SOS_ACKNOWLEDGED, {"acknowledged_by": user_id})
    return alert


def assign_sos_responder(
    db: Session,
    alert: models.SOSAlert,
    actor_id: Optional[str],
    contact_id: Optional[str] = None,
    responder_user_id: Optional[str] = None,
    note: Optional[str] = None,
) -> models.SOSAlert:
    """Assign a trusted contact or a family member as the responder and tell them directly."""
    _require_transition(alert, "RESPONDER_ASSIGNED")
    if contact_id:
        contact = (
            db.query(models.TrustedContact)
            .filter(models.TrustedContact.id == contact_id, models.TrustedContact.family_id == alert.family_id)
            .first()
        )
        if not contact:
            raise LookupError("Trusted contact not found in this family")
        name, phone, uid = contact.name, contact.phone, None
    elif responder_user_id:
        user = (
            db.query(models.User)
            .join(models.FamilyMember, models.FamilyMember.user_id == models.User.id)
            .filter(models.User.id == responder_user_id, models.FamilyMember.family_id == alert.family_id)
            .first()
        )
        if not user:
            raise LookupError("That person is not in this family")
        name, phone, uid = user.name, user.phone, user.id
    else:
        raise ValueError("Choose a trusted contact or family member to respond")

    now = utcnow()
    if not alert.acknowledged_at:
        alert.acknowledged_at = now
        alert.acknowledged_by = actor_id
    alert.status = models.SOSStatus.RESPONDER_ASSIGNED.value
    alert.responder_contact_id = contact_id
    alert.responder_user_id = uid
    alert.responder_name = name
    alert.responder_phone = phone
    alert.responder_assigned_at = now
    db.commit()

    who = _user_first_name(db, actor_id)
    log_sos_update(db, alert, "STATUS", f"{who} assigned {name} to respond." + (f" {note}" if note else ""), actor_id, alert.status)
    add_timeline_event(db, alert.family_id, "EMERGENCY", f"Responder assigned: {name}", note or f"Assigned by {who}", "IMPORTANT", actor_id)
    notify_users(
        db,
        alert.family_id,
        family_user_ids(db, alert.family_id, exclude=[actor_id] if actor_id else []),
        kind="SOS",
        title=f"{name} is responding to the SOS",
        body=note or f"Assigned by {who}.",
        severity="IMPORTANT",
        high_priority=True,
    )
    if not alert.is_drill:
        dispatch_background(_notify_responder, alert.id)
    _publish_sos(alert, events.SOS_UPDATED, {"responder_name": name})
    return alert


def _notify_responder(alert_id: str) -> None:
    from database import SessionLocal
    from notifications.escalation import build_sos_message
    from notifications.sms import ConsoleSmsProvider, get_sms_provider

    db = SessionLocal()
    try:
        alert = db.query(models.SOSAlert).filter(models.SOSAlert.id == alert_id).first()
        if not alert or not alert.responder_phone:
            return
        sms = get_sms_provider()
        text = f"DOR: You have been asked to respond to an SOS.\n{build_sos_message(db, alert)}"
        if isinstance(sms, ConsoleSmsProvider):
            message = f"SMS provider not configured; {alert.responder_name} was not messaged automatically. Please call them."
        elif sms.send(alert.responder_phone, text[:320]):
            message = f"SMS sent to {alert.responder_name}."
        else:
            message = f"SMS to {alert.responder_name} failed. Please call them."
        log_sos_update(db, alert, "DELIVERY", message)
    except Exception:
        logger.exception("Responder notification failed for %s", alert_id)
        db.rollback()
    finally:
        db.close()


def start_sos_response(db: Session, alert: models.SOSAlert, actor_id: Optional[str], note: Optional[str] = None) -> models.SOSAlert:
    if alert.status == models.SOSStatus.IN_PROGRESS.value:
        return alert
    _require_transition(alert, "IN_PROGRESS")
    alert.status = models.SOSStatus.IN_PROGRESS.value
    alert.in_progress_at = utcnow()
    if not alert.acknowledged_at:
        alert.acknowledged_at = alert.in_progress_at
        alert.acknowledged_by = actor_id
    db.commit()
    responder = alert.responder_name or _user_first_name(db, actor_id)
    message = note or f"{responder} is on the way."
    log_sos_update(db, alert, "STATUS", message, actor_id, alert.status)
    add_timeline_event(db, alert.family_id, "EMERGENCY", "SOS response in progress", message, "IMPORTANT", actor_id)
    notify_users(
        db,
        alert.family_id,
        family_user_ids(db, alert.family_id, exclude=[actor_id] if actor_id else []),
        kind="SOS",
        title="Help is on the way",
        body=message,
        severity="IMPORTANT",
        high_priority=True,
    )
    _publish_sos(alert, events.SOS_UPDATED)
    return alert


def add_sos_note(db: Session, alert: models.SOSAlert, actor_id: Optional[str], note: str) -> models.SOSUpdate:
    if alert.status not in models.SOS_OPEN_STATUSES:
        raise SOSTransitionError("This alert is closed")
    row = log_sos_update(db, alert, "NOTE", note, actor_id, alert.status)
    _publish_sos(alert, events.SOS_UPDATED, {"note": note[:120]})
    return row


def resolve_sos(db: Session, alert: models.SOSAlert, user_id: Optional[str], notes: Optional[str]) -> models.SOSAlert:
    if alert.status == models.SOSStatus.RESOLVED.value:
        return alert
    _require_transition(alert, "RESOLVED")
    alert.status = models.SOSStatus.RESOLVED.value
    alert.resolved_at = utcnow()
    alert.resolution_notes = notes or "Resolved by family member."
    db.commit()
    who = _user_first_name(db, user_id)
    log_sos_update(db, alert, "STATUS", f"Resolved by {who}: {alert.resolution_notes}", user_id, alert.status)
    add_timeline_event(db, alert.family_id, "EMERGENCY", "SOS resolved", alert.resolution_notes, "INFO", user_id)
    notify_users(
        db,
        alert.family_id,
        family_user_ids(db, alert.family_id, exclude=[user_id] if user_id else []),
        kind="SOS",
        title="SOS resolved",
        body=alert.resolution_notes,
        severity="INFO",
        push=True,
    )
    _publish_sos(alert, events.SOS_RESOLVED)
    return alert


def cancel_sos(db: Session, alert: models.SOSAlert, user_id: Optional[str], reason: Optional[str]) -> models.SOSAlert:
    if alert.status == models.SOSStatus.CANCELLED.value:
        return alert
    _require_transition(alert, "CANCELLED")
    alert.status = models.SOSStatus.CANCELLED.value
    alert.cancelled_at = utcnow()
    alert.resolution_notes = reason or "Cancelled - help no longer needed."
    db.commit()
    who = _user_first_name(db, user_id)
    log_sos_update(db, alert, "STATUS", f"Cancelled by {who}: {alert.resolution_notes}", user_id, alert.status)
    add_timeline_event(db, alert.family_id, "EMERGENCY", f"SOS cancelled by {who}", alert.resolution_notes, "INFO", user_id)
    notify_users(
        db,
        alert.family_id,
        family_user_ids(db, alert.family_id, exclude=[user_id] if user_id else []),
        kind="SOS",
        title=f"{who} cancelled the SOS",
        body=alert.resolution_notes,
        severity="INFO",
        high_priority=True,
    )
    _publish_sos(alert, events.SOS_RESOLVED, {"cancelled": True})
    return alert


# ─── Check-ins ───────────────────────────────────────────────────

MOOD_LABEL = {"GREAT": "feeling great", "GOOD": "doing well", "OKAY": "feeling okay", "UNWELL": "not feeling well"}


def record_checkin(
    db: Session,
    family_id: str,
    actor: Optional[models.User],
    mood: Optional[str] = None,
    note: Optional[str] = None,
) -> models.TimelineEvent:
    who = actor.name.split()[0] if actor else "Family member"
    title = f"{who} checked in" + (f": {MOOD_LABEL[mood]}" if mood else "")
    event = add_timeline_event(
        db,
        family_id,
        "CHECK_IN",
        title,
        note,
        "IMPORTANT" if mood == "UNWELL" else "INFO",
        actor.id if actor else None,
        publish=False,
    )
    events.publish(family_id, events.CHECK_IN, {"actor_id": actor.id if actor else None, "mood": mood, "title": title})
    if mood == "UNWELL":
        notify_users(
            db,
            family_id,
            family_user_ids(db, family_id, exclude=[actor.id] if actor else []),
            kind="CHECK_IN",
            title=f"{who} is not feeling well",
            body=note or "Please give them a call.",
            severity="IMPORTANT",
            high_priority=True,
        )
    return event


# ─── Pulse ───────────────────────────────────────────────────────

def compute_pulse(db: Session, family_id: str) -> schemas.PulseResponse:
    fid = family_id
    now = utcnow()

    total_emergency = (
        db.query(models.SOSAlert)
        .filter(
            models.SOSAlert.family_id == fid,
            models.SOSAlert.status.in_(models.SOS_OPEN_STATUSES),
            models.SOSAlert.is_drill == False,  # noqa: E712
        )
        .count()
    )

    meds = (
        db.query(models.Medication)
        .filter(models.Medication.family_id == fid, models.Medication.is_active == True)  # noqa: E712
        .all()
    )
    start, end = local_day_bounds_utc(now)
    todays_events = (
        db.query(models.MedicationEvent)
        .filter(
            models.MedicationEvent.family_id == fid,
            models.MedicationEvent.scheduled_time >= start,
            models.MedicationEvent.scheduled_time < end,
        )
        .all()
    )
    taken = sum(1 for e in todays_events if e.status == models.MedicationEventStatus.TAKEN.value)
    missed = sum(1 for e in todays_events if e.status == models.MedicationEventStatus.MISSED.value)
    low_stock = [m for m in meds if (m.stock or 0) <= LOW_STOCK_THRESHOLD]

    if missed > 0:
        med_status, med_detail = "Attention Needed", f"{missed} missed dose(s) today"
    elif not meds:
        med_status, med_detail = "No Active Prescriptions", "Add medications to track"
    elif taken > 0:
        med_status, med_detail = "On Track", f"{taken} taken today \u2022 {len(meds)} active"
    else:
        med_status, med_detail = "Scheduled", f"{len(meds)} prescriptions active"

    upcoming = (
        db.query(models.Appointment)
        .filter(
            models.Appointment.family_id == fid,
            models.Appointment.date >= now,
            models.Appointment.status != models.AppointmentStatus.CANCELLED.value,
        )
        .order_by(models.Appointment.date.asc())
        .first()
    )
    if upcoming:
        doc = doctor_display(upcoming.doctor_name)
        diff_days = (to_local(upcoming.date).date() - to_local(now).date()).days
        clock = format_local(upcoming.date)
        if diff_days <= 0:
            appt_status, appt_detail = "Today", f"{doc} ({clock})"
        elif diff_days == 1:
            appt_status, appt_detail = "Tomorrow", f"{doc} ({clock})"
        else:
            appt_status, appt_detail = f"In {diff_days} days", f"{doc} on {format_local(upcoming.date, '%b %d')}"
    else:
        appt_status, appt_detail = "None Soon", "No upcoming appointments"

    open_bills = (
        db.query(models.ServiceRequest)
        .filter(
            models.ServiceRequest.family_id == fid,
            models.ServiceRequest.service_type == models.ServiceType.ELECTRICITY_BILL.value,
            models.ServiceRequest.status == models.ServiceStatus.PENDING.value,
        )
        .order_by(models.ServiceRequest.due_date.asc())
        .all()
    )
    open_requests = (
        db.query(models.ServiceRequest)
        .filter(
            models.ServiceRequest.family_id == fid,
            models.ServiceRequest.status.in_(models.SERVICE_OPEN_STATUSES),
        )
        .count()
    )
    home_status = "Needs Action" if open_bills else "Normal"
    home_detail = f"{open_requests} open request(s)" if open_requests else "Everything looks good"

    if total_emergency > 0:
        health = "Critical Alert"
        attention = {
            "title": "\U0001F6A8 Active Emergency Alert",
            "description": "SOS triggered. Immediate assistance or family check-in required.",
            "type": "EMERGENCY",
        }
    elif missed > 0:
        health = "Needs Attention"
        attention = {
            "title": "Missed Medication Scheduled",
            "description": "One or more doses were not logged for today.",
            "type": "MEDICATION",
        }
    elif open_bills:
        health = "Stable"
        bill = open_bills[0]
        due = f" due {format_local(bill.due_date, '%d %b')}" if bill.due_date else ""
        attention = {
            "title": f"{bill.title or 'Electricity Bill'}{due}",
            "description": f"A payment of \u20b9{bill.cost:,.0f} is pending for the family home.",
            "type": "HOME",
            "reference_id": bill.id,
        }
    elif low_stock:
        health = "Stable"
        attention = {
            "title": f"Refill Reminder: {low_stock[0].name}",
            "description": f"Only {low_stock[0].stock} tablets remaining. Please order refill soon.",
            "type": "REFILL",
            "reference_id": low_stock[0].id,
        }
    else:
        health = "Stable"
        attention = None

    return schemas.PulseResponse(
        health=health,
        medication=med_status,
        medication_detail=med_detail,
        appointments=appt_status,
        appointment_detail=appt_detail,
        home=home_status,
        home_detail=home_detail,
        active_alerts=total_emergency,
        needs_attention=attention,
    )


def adherence_for_day(
    db: Session, family_id: str, now: Optional[datetime.datetime] = None, include_pending: bool = True
) -> Dict:
    """Compute taken/missed/skipped doses for the local day containing `now`.

    With `include_pending` (end-of-day semantics) unconfirmed doses count as missed; otherwise they are ignored.
    """
    start, end = local_day_bounds_utc(now)
    rows = (
        db.query(models.MedicationEvent)
        .filter(
            models.MedicationEvent.family_id == family_id,
            models.MedicationEvent.scheduled_time >= start,
            models.MedicationEvent.scheduled_time < end,
        )
        .all()
    )
    counts = {"TAKEN": 0, "MISSED": 0, "SKIPPED": 0, "SCHEDULED": 0}
    for row in rows:
        counts[row.status] = counts.get(row.status, 0) + 1
    # Doses never actioned by end of day count as missed
    missed_total = counts["MISSED"] + (counts["SCHEDULED"] if include_pending else 0)
    total = counts["TAKEN"] + missed_total + counts["SKIPPED"]
    pct = round(100.0 * counts["TAKEN"] / total, 1) if total else None
    return {
        "taken": counts["TAKEN"],
        "missed": missed_total,
        "skipped": counts["SKIPPED"],
        "total": total,
        "adherence_pct": pct,
        "date": local_date_str(now),
    }


# ─── Narrative pulse ─────────────────────────────────────────────

def _greeting_word(now: datetime.datetime) -> str:
    hour = to_local(now).hour
    if hour < 12:
        return "Good morning"
    if hour < 17:
        return "Good afternoon"
    return "Good evening"


def _relative_day(when: datetime.datetime, now: datetime.datetime) -> str:
    diff = (to_local(when).date() - to_local(now).date()).days
    if diff == 0:
        return f"today at {format_local(when)}"
    if diff == 1:
        return f"tomorrow at {format_local(when)}"
    if diff < 7:
        return f"on {format_local(when, '%A')} at {format_local(when)}"
    return f"on {format_local(when, '%d %b')} at {format_local(when)}"


def latest_parent_check_in(db: Session, family_id: str, now: datetime.datetime) -> Optional[Dict]:
    parent_ids = [p.id for p in family_parents(db, family_id)]
    if not parent_ids:
        return None
    start, _ = local_day_bounds_utc(now)
    row = (
        db.query(models.TimelineEvent)
        .filter(
            models.TimelineEvent.family_id == family_id,
            models.TimelineEvent.event_type == "CHECK_IN",
            models.TimelineEvent.actor_id.in_(parent_ids),
            models.TimelineEvent.timestamp >= start - datetime.timedelta(days=2),
        )
        .order_by(models.TimelineEvent.timestamp.desc())
        .first()
    )
    if not row:
        return None
    return {"at": row.timestamp.isoformat() + "Z", "title": row.title, "note": row.description, "today": row.timestamp >= start, "_ts": row.timestamp}


def compose_story(
    db: Session,
    family_id: str,
    viewer: Optional[models.User],
    pulse: schemas.PulseResponse,
    can_meds: bool,
    can_health: bool,
    can_home: bool,
    now: Optional[datetime.datetime] = None,
) -> schemas.PulseResponse:
    """Turn live family data into a short, honest narrative tailored to who is looking."""
    now = now or utcnow()
    is_parent_view = bool(viewer and viewer.role == models.UserRole.PARENT.value)
    parent = family_parents(db, family_id)
    parent_name = parent[0].name.split()[0] if parent else None
    subject = "You" if is_parent_view else (parent_name or "Your parent")
    viewer_name = viewer.name.split()[0] if viewer else None
    suffix = " ji" if is_parent_view else ""
    pulse.greeting = f"{_greeting_word(now)}{', ' + viewer_name + suffix if viewer_name else ''}"
    pulse.parent_name = parent_name
    story: List[schemas.PulseStoryItem] = []

    open_sos = (
        db.query(models.SOSAlert)
        .filter(models.SOSAlert.family_id == family_id, models.SOSAlert.status.in_(models.SOS_OPEN_STATUSES))
        .order_by(models.SOSAlert.created_at.desc())
        .all()
    )
    pulse.active_sos = [
        {"id": a.id, "status": a.status, "status_label": SOS_STATUS_LABEL.get(a.status, a.status), "is_drill": bool(a.is_drill), "created_at": a.created_at.isoformat() + "Z"}
        for a in open_sos
    ]
    for alert in open_sos:
        who = _user_first_name(db, alert.triggered_by, parent_name or "Someone")
        label = SOS_STATUS_LABEL.get(alert.status, alert.status).lower()
        if alert.is_drill:
            text = f"Practice SOS drill from {who} is open ({label})."
        elif is_parent_view and viewer and alert.triggered_by == viewer.id:
            text = f"Your SOS is active: {label}." + (f" {alert.responder_name} is responding." if alert.responder_name else "")
        else:
            text = f"{who} asked for help {format_local(alert.created_at)} — {label}."
        story.append(schemas.PulseStoryItem(kind="SOS", tone="attention" if alert.is_drill else "critical", text=text, ref_id=alert.id))

    check_in = latest_parent_check_in(db, family_id, now)
    if check_in:
        pulse.last_check_in = {k: v for k, v in check_in.items() if not k.startswith("_")}
    if not is_parent_view and parent_name:
        if check_in and check_in["today"]:
            unwell = "not feeling well" in (check_in["title"] or "")
            story.append(
                schemas.PulseStoryItem(
                    kind="CHECK_IN",
                    tone="attention" if unwell else "good",
                    text=f"{check_in['title']} at {format_local(check_in['_ts'])}." + (f" “{check_in['note']}”" if check_in.get("note") else ""),
                )
            )
        elif to_local(now).hour >= 11:
            story.append(schemas.PulseStoryItem(kind="CHECK_IN", tone="neutral", text=f"{parent_name} hasn't checked in yet today. A quick call might be nice."))

    if can_meds:
        slots = todays_dose_slots(db, family_id, now)
        taken = [x for x in slots if x.status == "TAKEN"]
        missed = [x for x in slots if x.status == "MISSED"]
        due = [x for x in slots if x.status == "DUE"]
        upcoming = [x for x in slots if x.status == "UPCOMING"]
        pulse.doses_today = {"taken": len(taken), "missed": len(missed), "due": len(due), "upcoming": len(upcoming), "total": len(slots)}
        for m in missed:
            story.append(schemas.PulseStoryItem(kind="MEDICATION", tone="critical", text=f"{m.medication_name} ({m.time_local}) was missed.", ref_id=m.medication_id))
        for d in due:
            text = (
                f"Time for your {d.medication_name} ({d.dosage})."
                if is_parent_view
                else f"{parent_name or 'Your parent'}'s {d.medication_name} was due at {format_local(d.scheduled_time)} and isn't confirmed yet."
            )
            story.append(schemas.PulseStoryItem(kind="MEDICATION", tone="attention", text=text, ref_id=d.medication_id))
        if slots and not missed and not due:
            if taken and not upcoming:
                text = "You've taken all your medicines today. Well done!" if is_parent_view else f"{subject} has taken all of today's medicines."
                story.append(schemas.PulseStoryItem(kind="MEDICATION", tone="good", text=text))
            elif taken:
                nxt = upcoming[0]
                verb = "have" if is_parent_view else "has"
                text = f"{subject} {verb} taken {len(taken)} of {len(slots)} doses. Next: {nxt.medication_name} at {format_local(nxt.scheduled_time)}."
                story.append(schemas.PulseStoryItem(kind="MEDICATION", tone="good", text=text))
            elif upcoming:
                nxt = upcoming[0]
                story.append(schemas.PulseStoryItem(kind="MEDICATION", tone="neutral", text=f"Next medicine: {nxt.medication_name} at {format_local(nxt.scheduled_time)}."))
        low = (
            db.query(models.Medication)
            .filter(models.Medication.family_id == family_id, models.Medication.is_active == True, models.Medication.stock <= LOW_STOCK_THRESHOLD)  # noqa: E712
            .all()
        )
        for med in low[:2]:
            story.append(schemas.PulseStoryItem(kind="REFILL", tone="attention", text=f"{med.name} is running low ({med.stock} left).", ref_id=med.id))

    if can_health:
        appt = (
            db.query(models.Appointment)
            .filter(
                models.Appointment.family_id == family_id,
                models.Appointment.date >= now - datetime.timedelta(hours=2),
                models.Appointment.status.in_([models.AppointmentStatus.UPCOMING.value, models.AppointmentStatus.CONFIRMED.value, models.AppointmentStatus.IN_PROGRESS.value]),
            )
            .order_by(models.Appointment.date.asc())
            .first()
        )
        if appt and appt.date <= now + datetime.timedelta(days=3):
            who = "You have" if is_parent_view else f"{parent_name or 'Your parent'} has"
            place = f" at {appt.location}" if appt.location else ""
            story.append(
                schemas.PulseStoryItem(
                    kind="APPOINTMENT",
                    tone="neutral",
                    text=f"{who} an appointment with {doctor_display(appt.doctor_name)} {_relative_day(appt.date, now)}{place}.",
                    ref_id=appt.id,
                )
            )

    if can_home:
        open_rows = (
            db.query(models.ServiceRequest)
            .filter(models.ServiceRequest.family_id == family_id, models.ServiceRequest.status.in_(models.SERVICE_OPEN_STATUSES))
            .order_by(models.ServiceRequest.created_at.asc())
            .all()
        )
        pulse.open_requests = len(open_rows)
        to_confirm = [r for r in open_rows if r.status == models.ServiceStatus.COMPLETED.value]
        waiting = [r for r in open_rows if r.status == models.ServiceStatus.PENDING.value]
        moving = [r for r in open_rows if r.status in (models.ServiceStatus.ASSIGNED.value, models.ServiceStatus.IN_PROGRESS.value)]
        for r in to_confirm[:2]:
            story.append(schemas.PulseStoryItem(kind="HOME", tone="attention", text=f"{r.provider_name or 'The provider'} says “{r.title}” is done — please confirm.", ref_id=r.id))
        if waiting:
            noun = "request is" if len(waiting) == 1 else "requests are"
            story.append(schemas.PulseStoryItem(kind="HOME", tone="attention", text=f"{len(waiting)} home assistance {noun} waiting for a provider.", ref_id=waiting[0].id))
        for r in moving[:2]:
            state = "is on it" if r.status == models.ServiceStatus.IN_PROGRESS.value else "has accepted"
            story.append(schemas.PulseStoryItem(kind="HOME", tone="neutral", text=f"{r.provider_name or 'A provider'} {state}: {r.title}.", ref_id=r.id))

    if is_parent_view and viewer:
        start, _ = local_day_bounds_utc(now)
        msg = (
            db.query(models.FamilyMessage)
            .filter(
                models.FamilyMessage.family_id == family_id,
                models.FamilyMessage.sender_id != viewer.id,
                models.FamilyMessage.created_at >= start,
            )
            .order_by(models.FamilyMessage.created_at.desc())
            .first()
        )
        if msg:
            sender = msg.sender.name.split()[0] if msg.sender else "Family"
            if msg.message_type == models.MessageType.PRESENCE.value:
                text = f"{sender} is thinking of you: “{msg.content}”"
            elif msg.message_type == models.MessageType.AUDIO.value:
                text = f"{sender} sent you a voice note."
            else:
                text = f"{sender} sent you a message: “{(msg.content or '')[:80]}”"
            story.append(schemas.PulseStoryItem(kind="MESSAGE", tone="good", text=text, ref_id=msg.id))

    needs_attention = any(i.tone in ("attention", "critical") for i in story)
    pulse.all_clear = not needs_attention
    story.append(
        schemas.PulseStoryItem(
            kind="ALL_CLEAR",
            tone="good" if not needs_attention else "neutral",
            text="Nothing needs your attention right now." if not needs_attention else "Everything else looks calm.",
        )
    )
    order = {"critical": 0, "attention": 1, "good": 2, "neutral": 3}
    head = [i for i in story if i.kind != "ALL_CLEAR"]
    head.sort(key=lambda i: order.get(i.tone, 3))
    pulse.story = head + [story[-1]]
    return pulse
