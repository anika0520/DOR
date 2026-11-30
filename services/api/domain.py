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
from timeutil import format_local, local_date_str, local_day_bounds_utc, to_local, utcnow

logger = logging.getLogger("dor.domain")

LOW_STOCK_THRESHOLD = 10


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
) -> models.Medication:
    med = models.Medication(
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
) -> Dict:
    """Record TAKEN / MISSED / SKIPPED for a medication, reconciling with any pending scheduled dose."""
    now = utcnow()
    stock_before = med.stock or 0
    if action == "TAKEN" and med.stock and med.stock > 0:
        med.stock -= 1

    event = _pending_event_for(db, med, now)
    if event:
        event.status = action
        event.actioned_at = now
        event.actioned_by = actor_id
    else:
        db.add(
            models.MedicationEvent(
                medication_id=med.id,
                family_id=family_id,
                scheduled_time=now,
                status=action,
                actioned_at=now,
                actioned_by=actor_id,
            )
        )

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
    }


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
) -> models.Appointment:
    appt = models.Appointment(
        family_id=family_id,
        doctor_name=doctor_name,
        specialty=specialty,
        date=date,
        location=location,
        notes=notes,
        status=models.AppointmentStatus.UPCOMING.value,
    )
    db.add(appt)
    db.commit()
    db.refresh(appt)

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


def update_appointment_status(
    db: Session, family_id: str, appt: models.Appointment, new_status: str, actor_id: Optional[str] = None
) -> models.Appointment:
    old = appt.status
    appt.status = new_status
    db.commit()
    add_timeline_event(
        db,
        family_id,
        "REMINDER",
        f"Appointment {new_status.capitalize()}: {doctor_display(appt.doctor_name)}",
        f"Status updated from {old} to {new_status}",
        "INFO",
        actor_id,
    )
    events.publish(family_id, events.APPOINTMENT_CHANGED, {"appointment_id": appt.id, "status": new_status})
    return appt


# ─── SOS ─────────────────────────────────────────────────────────

def raise_sos(
    db: Session,
    family_id: str,
    user_id: Optional[str],
    note: Optional[str] = None,
    latitude: Optional[float] = None,
    longitude: Optional[float] = None,
    source: str = "DASHBOARD",
) -> models.SOSAlert:
    if latitude is None and longitude is None:
        latitude, longitude = last_known_position(db, family_id, user_id)
    alert = models.SOSAlert(
        family_id=family_id,
        triggered_by=user_id,
        status=models.SOSStatus.ACTIVE.value,
        source=source,
        note=note,
        latitude=latitude,
        longitude=longitude,
    )
    db.add(alert)
    db.commit()
    db.refresh(alert)

    add_timeline_event(
        db,
        family_id,
        "EMERGENCY",
        "\U0001F6A8 SOS Alert Triggered!",
        note or "Emergency response workflow activated. Family members notified.",
        "CRITICAL",
        user_id,
    )
    notify_users(
        db,
        family_id,
        family_user_ids(db, family_id, exclude=[user_id] if user_id else []),
        kind="SOS",
        title="Emergency SOS triggered",
        body=note or "Immediate attention required.",
        severity="CRITICAL",
        push=False,
    )
    events.publish(
        family_id,
        events.SOS_TRIGGERED,
        {"alert_id": alert.id, "status": alert.status, "latitude": latitude, "longitude": longitude, "source": source},
    )
    dispatch_background(dispatch_sos_alert, alert.id)
    return alert


def acknowledge_sos(db: Session, alert: models.SOSAlert, user_id: Optional[str]) -> models.SOSAlert:
    alert.status = models.SOSStatus.ACKNOWLEDGED.value
    alert.acknowledged_by = user_id
    alert.acknowledged_at = utcnow()
    db.commit()
    add_timeline_event(
        db,
        alert.family_id,
        "EMERGENCY",
        "SOS Alert Acknowledged",
        "A family member is attending to the alert.",
        "IMPORTANT",
        user_id,
    )
    events.publish(alert.family_id, events.SOS_ACKNOWLEDGED, {"alert_id": alert.id, "acknowledged_by": user_id})
    return alert


def resolve_sos(db: Session, alert: models.SOSAlert, user_id: Optional[str], notes: Optional[str]) -> models.SOSAlert:
    alert.status = models.SOSStatus.RESOLVED.value
    alert.resolved_at = utcnow()
    alert.resolution_notes = notes or "Resolved by family member."
    db.commit()
    add_timeline_event(db, alert.family_id, "EMERGENCY", "SOS Alert Resolved", alert.resolution_notes, "INFO", user_id)
    events.publish(alert.family_id, events.SOS_RESOLVED, {"alert_id": alert.id})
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
            models.SOSAlert.status.in_([models.SOSStatus.ACTIVE.value, models.SOSStatus.ACKNOWLEDGED.value]),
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
            models.ServiceRequest.status.in_([models.ServiceStatus.PENDING.value, models.ServiceStatus.IN_PROGRESS.value]),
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


def adherence_for_day(db: Session, family_id: str, now: Optional[datetime.datetime] = None) -> Dict:
    """Compute taken/missed/pending doses for the local day containing `now`."""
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
    missed_total = counts["MISSED"] + counts["SCHEDULED"]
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
