"""Scheduled jobs: dose reminders, missed-dose escalation, SOS escalation, appointment reminders
and the nightly Daily Pulse.

Every function takes an explicit session and `now` (naive UTC) so it is trivially testable. The
`run_*` wrappers own their session and are what the worker / embedded scheduler invoke.
"""
import datetime
import logging
from dataclasses import dataclass
from typing import Callable, Dict, List, Optional

from sqlalchemy.orm import Session

import domain
import events
import models
from database import SessionLocal
from notifications.escalation import escalate_unacknowledged_sos
from notifications.service import family_user_ids, notify_users
from timeline import add_timeline_event
from timeutil import (
    LOCAL_TZ,
    format_local,
    local_date_str,
    local_to_utc_naive,
    medication_times,
    to_local,
    utcnow,
)

logger = logging.getLogger("dor.jobs")

REMINDER_LEAD_MINUTES = 15
CHILD_ALERT_AFTER_MINUTES = 45
AUTO_MISS_AFTER_MINUTES = int(domain.UNCONFIRMED_IS_MISSED_AFTER.total_seconds() // 60)
BACKFILL_LIMIT_MINUTES = 240


def _slot_time(local_date: datetime.date, hhmm: str) -> datetime.datetime:
    hour, minute = (int(x) for x in hhmm.split(":"))
    return local_to_utc_naive(datetime.datetime(local_date.year, local_date.month, local_date.day, hour, minute, tzinfo=LOCAL_TZ))


def _first_name(user: models.User) -> str:
    return user.name.split()[0]


# ─── Medication reminders ────────────────────────────────────────

def materialise_dose_events(db: Session, now: Optional[datetime.datetime] = None) -> int:
    """Create SCHEDULED events for today's doses that are due soon (idempotent)."""
    now = now or utcnow()
    local_date = to_local(now).date()
    created = 0
    meds = db.query(models.Medication).filter(models.Medication.is_active == True).all()  # noqa: E712
    for med in meds:
        for hhmm in medication_times(med.reminder_times, med.schedule):
            when = _slot_time(local_date, hhmm)
            if now < when - datetime.timedelta(minutes=REMINDER_LEAD_MINUTES):
                continue
            if now - when > datetime.timedelta(minutes=BACKFILL_LIMIT_MINUTES):
                continue
            if med.created_at and when < med.created_at - datetime.timedelta(minutes=30):
                continue
            exists = (
                db.query(models.MedicationEvent.id)
                .filter(
                    models.MedicationEvent.medication_id == med.id,
                    models.MedicationEvent.scheduled_time >= when - datetime.timedelta(minutes=90),
                    models.MedicationEvent.scheduled_time <= when + datetime.timedelta(minutes=90),
                )
                .first()
            )
            if exists:
                continue
            db.add(
                models.MedicationEvent(
                    medication_id=med.id,
                    family_id=med.family_id,
                    scheduled_time=when,
                    status=models.MedicationEventStatus.SCHEDULED.value,
                )
            )
            created += 1
    db.commit()
    return created


def send_medication_reminders(db: Session, now: Optional[datetime.datetime] = None) -> int:
    """Remind parents about doses that are due (runs every 15 minutes)."""
    now = now or utcnow()
    materialise_dose_events(db, now)
    due = (
        db.query(models.MedicationEvent)
        .filter(
            models.MedicationEvent.status == models.MedicationEventStatus.SCHEDULED.value,
            models.MedicationEvent.reminder_sent_at.is_(None),
            models.MedicationEvent.scheduled_time <= now + datetime.timedelta(minutes=REMINDER_LEAD_MINUTES),
        )
        .all()
    )
    sent = 0
    for event in due:
        med = event.medication
        parents = [p.id for p in domain.family_parents(db, event.family_id)]
        notify_users(
            db,
            event.family_id,
            parents,
            kind="MEDICATION_REMINDER",
            title=f"Time for {med.name}",
            body=f"{med.dosage} \u2022 {med.schedule} (due {format_local(event.scheduled_time)}). Tap to confirm.",
            severity="INFO",
            high_priority=True,
            data={"medication_id": med.id, "event_id": event.id},
        )
        event.reminder_sent_at = now
        db.commit()
        sent += 1
    return sent


def escalate_missed_doses(db: Session, now: Optional[datetime.datetime] = None) -> Dict[str, int]:
    """Alert the children when a dose is still pending 45 minutes after its time; auto-miss after 3 hours."""
    now = now or utcnow()
    alerted = missed = 0

    to_alert = (
        db.query(models.MedicationEvent)
        .filter(
            models.MedicationEvent.status == models.MedicationEventStatus.SCHEDULED.value,
            models.MedicationEvent.child_alerted_at.is_(None),
            models.MedicationEvent.scheduled_time <= now - datetime.timedelta(minutes=CHILD_ALERT_AFTER_MINUTES),
        )
        .all()
    )
    for event in to_alert:
        med = event.medication
        label = domain.parent_label(db, event.family_id)
        notify_users(
            db,
            event.family_id,
            family_user_ids(db, event.family_id, role=models.UserRole.CHILD.value),
            kind="MISSED_DOSE",
            title=f"{label} hasn't confirmed {med.name}",
            body=f"Due at {format_local(event.scheduled_time)}. Still pending after {CHILD_ALERT_AFTER_MINUTES} minutes - a quick call may help.",
            severity="IMPORTANT",
            high_priority=True,
            data={"medication_id": med.id, "event_id": event.id},
        )
        event.child_alerted_at = now
        db.commit()
        alerted += 1

    overdue = (
        db.query(models.MedicationEvent)
        .filter(
            models.MedicationEvent.status == models.MedicationEventStatus.SCHEDULED.value,
            models.MedicationEvent.scheduled_time <= now - datetime.timedelta(minutes=AUTO_MISS_AFTER_MINUTES),
        )
        .all()
    )
    for event in overdue:
        med = event.medication
        event.status = models.MedicationEventStatus.MISSED.value
        db.commit()
        add_timeline_event(
            db,
            event.family_id,
            "MEDICATION",
            f"Medication Missed: {med.name}",
            f"{med.dosage} scheduled for {format_local(event.scheduled_time)} was not confirmed",
            "CRITICAL",
        )
        events.publish(
            event.family_id,
            events.MEDICATION_MISSED,
            {"medication_id": med.id, "name": med.name, "status": "MISSED", "remaining_stock": med.stock},
        )
        missed += 1
    return {"alerted": alerted, "missed": missed}


def send_appointment_reminders(db: Session, now: Optional[datetime.datetime] = None) -> int:
    """Remind the whole family about appointments in the next 24 hours (once)."""
    now = now or utcnow()
    upcoming = (
        db.query(models.Appointment)
        .filter(
            models.Appointment.reminder_sent_at.is_(None),
            models.Appointment.status.in_(
                [models.AppointmentStatus.UPCOMING.value, models.AppointmentStatus.CONFIRMED.value]
            ),
            models.Appointment.date > now,
            models.Appointment.date <= now + datetime.timedelta(hours=24),
        )
        .all()
    )
    for appt in upcoming:
        notify_users(
            db,
            appt.family_id,
            family_user_ids(db, appt.family_id),
            kind="APPOINTMENT",
            title=f"Appointment soon: {domain.doctor_display(appt.doctor_name)}",
            body=f"{format_local(appt.date, '%a %d %b, %I:%M %p')} \u2022 {appt.location or 'Clinic'}",
            data={"appointment_id": appt.id},
        )
        appt.reminder_sent_at = now
        db.commit()
    return len(upcoming)


# ─── Daily pulse ─────────────────────────────────────────────────

def generate_daily_briefing(
    db: Session, family_id: str, briefing_date: Optional[str] = None, now: Optional[datetime.datetime] = None
) -> models.DailyBriefing:
    """Compute today's adherence and compose the family briefing for `briefing_date` (default: today)."""
    now = now or utcnow()
    date_str = briefing_date or local_date_str(now)
    family = db.query(models.Family).filter(models.Family.id == family_id).first()
    adherence = domain.adherence_for_day(db, family_id, now)

    day_start = _slot_time(datetime.date.fromisoformat(date_str), "00:00")
    agenda = (
        db.query(models.Appointment)
        .filter(
            models.Appointment.family_id == family_id,
            models.Appointment.status != models.AppointmentStatus.CANCELLED.value,
            models.Appointment.date >= day_start,
            models.Appointment.date < day_start + datetime.timedelta(days=1),
        )
        .order_by(models.Appointment.date.asc())
        .all()
    )
    pending = (
        db.query(models.ServiceRequest)
        .filter(
            models.ServiceRequest.family_id == family_id,
            models.ServiceRequest.status.in_(models.SERVICE_OPEN_STATUSES),
        )
        .all()
    )
    low_stock = (
        db.query(models.Medication)
        .filter(
            models.Medication.family_id == family_id,
            models.Medication.is_active == True,  # noqa: E712
            models.Medication.stock <= domain.LOW_STOCK_THRESHOLD,
        )
        .all()
    )
    since = now - datetime.timedelta(hours=24)
    sos_count = (
        db.query(models.SOSAlert)
        .filter(models.SOSAlert.family_id == family_id, models.SOSAlert.created_at >= since)
        .count()
    )

    parts: List[str] = []
    if adherence["total"]:
        parts.append(
            f"Medication adherence: {adherence['adherence_pct']:.0f}% "
            f"({adherence['taken']} of {adherence['total']} doses taken"
            + (f", {adherence['missed']} missed" if adherence["missed"] else "")
            + ")."
        )
    else:
        parts.append("No scheduled doses were tracked today.")
    if sos_count:
        parts.append(f"{sos_count} emergency alert(s) in the last 24 hours.")
    if agenda:
        parts.append(
            "On the calendar: "
            + "; ".join(f"{domain.doctor_display(a.doctor_name)} at {format_local(a.date)}" for a in agenda)
            + "."
        )
    if pending:
        total = sum(p.cost or 0 for p in pending)
        parts.append(f"{len(pending)} home request(s) pending" + (f" (\u20b9{total:,.0f})." if total else "."))
    if low_stock:
        parts.append("Refill soon: " + ", ".join(f"{m.name} ({m.stock} left)" for m in low_stock) + ".")
    if len(parts) == 1 and adherence["adherence_pct"] in (None, 100.0) and not sos_count:
        parts.append("Everything looks calm. Nothing needs your attention.")
    summary = f"{family.name if family else 'Family'} pulse for {date_str}: " + " ".join(parts)

    payload = {
        "adherence": adherence,
        "appointments": [
            {"doctor": domain.doctor_display(a.doctor_name), "time": format_local(a.date), "location": a.location}
            for a in agenda
        ],
        "pending_requests": [{"title": p.title, "cost": p.cost} for p in pending],
        "low_stock": [{"name": m.name, "stock": m.stock} for m in low_stock],
        "sos_last_24h": sos_count,
    }

    row = (
        db.query(models.DailyBriefing)
        .filter(models.DailyBriefing.family_id == family_id, models.DailyBriefing.briefing_date == date_str)
        .first()
    )
    if row is None:
        row = models.DailyBriefing(family_id=family_id, briefing_date=date_str)
        db.add(row)
    row.adherence_pct = adherence["adherence_pct"]
    row.summary = summary
    row.payload = payload
    row.created_at = now
    db.commit()
    db.refresh(row)
    events.publish(family_id, events.BRIEFING_READY, {"briefing_date": date_str})
    return row


def generate_nightly_briefings(db: Session, now: Optional[datetime.datetime] = None) -> int:
    """Run at 23:59 local: compute today's adherence and publish tomorrow's briefing for every family."""
    now = now or utcnow()
    tomorrow = (to_local(now).date() + datetime.timedelta(days=1)).isoformat()
    count = 0
    for family in db.query(models.Family).all():
        try:
            row = generate_daily_briefing(db, family.id, tomorrow, now)
            notify_users(
                db,
                family.id,
                family_user_ids(db, family.id, role=models.UserRole.CHILD.value),
                kind="BRIEFING",
                title="Your family pulse for tomorrow is ready",
                body=row.summary[:200],
                push=False,
            )
            count += 1
        except Exception:
            logger.exception("Briefing generation failed for family %s", family.id)
            db.rollback()
    return count


# ─── Session-owning wrappers + schedule ──────────────────────────

def _with_session(fn: Callable[[Session], object]) -> object:
    db = SessionLocal()
    try:
        return fn(db)
    except Exception:
        logger.exception("Job %s failed", getattr(fn, "__name__", fn))
        db.rollback()
        return None
    finally:
        db.close()


def run_medication_reminders() -> object:
    return _with_session(send_medication_reminders)


def run_missed_dose_escalation() -> object:
    return _with_session(escalate_missed_doses)


def run_sos_escalation() -> object:
    return _with_session(escalate_unacknowledged_sos)


def run_appointment_reminders() -> object:
    return _with_session(send_appointment_reminders)


def run_daily_pulse() -> object:
    return _with_session(generate_nightly_briefings)


@dataclass(frozen=True)
class JobSpec:
    id: str
    func: Callable[[], object]
    interval_seconds: Optional[int] = None
    cron: Optional[Dict[str, int]] = None  # APScheduler cron kwargs (local timezone)


SCHEDULE: List[JobSpec] = [
    JobSpec("medication_reminders", run_medication_reminders, interval_seconds=15 * 60),
    JobSpec("missed_dose_escalation", run_missed_dose_escalation, interval_seconds=5 * 60),
    JobSpec("sos_escalation", run_sos_escalation, interval_seconds=60),
    JobSpec("appointment_reminders", run_appointment_reminders, interval_seconds=30 * 60),
    JobSpec("daily_pulse", run_daily_pulse, cron={"hour": 23, "minute": 59}),
]
