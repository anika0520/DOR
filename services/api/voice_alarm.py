"""Family Voice Alarm: which familiar voice speaks which reminder, and when.

The plan is computed on the server (it knows medicines, appointments and consent state) and
scheduled on the parent's phone as local notifications at absolute UTC instants, so alarms still
fire offline, in the background, and after the phone's time zone changes.
"""
import datetime
import hashlib
from typing import Dict, List, Optional, Tuple

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import models
import voice_synthesis
from timeutil import LOCAL_TZ, local_to_utc_naive, medication_times, to_local, utcnow

CATEGORIES = [c.value for c in models.ReminderCategory]
CONSENT_VERSION = "2026-12"
CONSENT_STATEMENT = (
    "I am recording my own voice. I agree that DOR may store these recordings encrypted and play them to my "
    "family's parent(s) as reminders. I can revoke this consent at any time, which deletes my recordings and "
    "anything generated from them. My voice will not be recreated by a synthesis service unless I separately "
    "turn that on."
)
SYNTHESIS_CONSENT_STATEMENT = (
    "I agree that DOR may send my own voice samples to its configured voice synthesis provider to create a "
    "custom voice used only to speak DOR's reminder messages to my family. Turning this off deletes the custom voice."
)

APPOINTMENT_LEAD = datetime.timedelta(hours=2)
CHECK_IN_TIME = "10:00"

# What the voice owner is asked to record: generic, reusable, no times or medicine names.
PHRASE_SCRIPTS: Dict[str, str] = {
    "MEDICATION": "{addr}, it's time for your medicine. Please take it!",
    "APPOINTMENT": "{addr}, you have a doctor's appointment coming up. Please get ready.",
    "FAMILY_REMINDER": "{addr}, here's a little reminder from all of us.",
    "CHECK_IN": "{addr}, how are you feeling today? Tap I'm okay so we know.",
}

CATEGORY_LABEL = {
    "MEDICATION": "Medicine reminders",
    "APPOINTMENT": "Doctor appointments",
    "FAMILY_REMINDER": "Family reminders",
    "CHECK_IN": "Daily check-in",
}

DEFAULT_ENABLED = {"MEDICATION": True, "APPOINTMENT": True, "FAMILY_REMINDER": True, "CHECK_IN": False}


def _period(local_hour: int) -> str:
    if local_hour < 12:
        return "morning"
    if local_hour < 16:
        return "afternoon"
    if local_hour < 20:
        return "evening"
    return "night"


def _time_label(local_dt: datetime.datetime) -> str:
    return local_dt.strftime("%I:%M %p").lstrip("0")


# ─── Settings ────────────────────────────────────────────────────

def get_settings(db: Session, family_id: str, user_id: str) -> models.VoiceAlarmSettings:
    row = (
        db.query(models.VoiceAlarmSettings)
        .filter(models.VoiceAlarmSettings.family_id == family_id, models.VoiceAlarmSettings.user_id == user_id)
        .first()
    )
    if row is None:
        row = models.VoiceAlarmSettings(
            family_id=family_id,
            user_id=user_id,
            category_profiles={c: None for c in CATEGORIES},
            category_enabled=dict(DEFAULT_ENABLED),
            enabled=True,
            alarm_tone="CHIME",
            vibrate=True,
            snooze_minutes=10,
            repeat_count=2,
            repeat_interval_minutes=5,
            escalate_to_family=True,
            quiet_hours_enabled=False,
            quiet_start="22:00",
            quiet_end="07:00",
        )
        db.add(row)
        try:
            db.commit()
        except IntegrityError:
            # Two first requests (e.g. settings + plan loading in parallel) raced to create defaults.
            db.rollback()
            return (
                db.query(models.VoiceAlarmSettings)
                .filter(models.VoiceAlarmSettings.family_id == family_id, models.VoiceAlarmSettings.user_id == user_id)
                .one()
            )
        db.refresh(row)
    return row


def settings_dict(row: models.VoiceAlarmSettings) -> Dict:
    profiles = {c: (row.category_profiles or {}).get(c) for c in CATEGORIES}
    enabled = {c: bool((row.category_enabled or {}).get(c, DEFAULT_ENABLED[c])) for c in CATEGORIES}
    return {
        "user_id": row.user_id,
        "enabled": row.enabled,
        "default_profile_id": row.default_profile_id,
        "category_profiles": profiles,
        "category_enabled": enabled,
        "alarm_tone": row.alarm_tone,
        "vibrate": row.vibrate,
        "snooze_minutes": row.snooze_minutes,
        "repeat_count": row.repeat_count,
        "repeat_interval_minutes": row.repeat_interval_minutes,
        "escalate_to_family": row.escalate_to_family,
        "quiet_hours_enabled": row.quiet_hours_enabled,
        "quiet_start": row.quiet_start,
        "quiet_end": row.quiet_end,
        "updated_at": row.updated_at,
    }


# ─── Voice resolution ────────────────────────────────────────────

def usable_profiles(db: Session, family_id: str) -> Dict[str, models.VoiceProfile]:
    rows = (
        db.query(models.VoiceProfile)
        .filter(
            models.VoiceProfile.family_id == family_id,
            models.VoiceProfile.status == models.VoiceProfileStatus.ACTIVE.value,
            models.VoiceProfile.is_active == True,  # noqa: E712
        )
        .all()
    )
    return {p.id: p for p in rows}


def latest_phrase(profile: models.VoiceProfile, category: str) -> Optional[models.VoiceClip]:
    phrases = [c for c in profile.clips if c.kind == models.VoiceClipKind.PHRASE.value and c.phrase_key == category]
    return max(phrases, key=lambda c: c.created_at or datetime.datetime.min) if phrases else None


def _synth_ready(profile: models.VoiceProfile) -> bool:
    return bool(profile.synthesis_voice_id and profile.synthesis_consent_at and voice_synthesis.available())


def resolve_voice(
    settings_row: models.VoiceAlarmSettings, profiles: Dict[str, models.VoiceProfile], category: str
) -> Tuple[Optional[models.VoiceProfile], Optional[models.VoiceClip], str, Optional[str]]:
    """Return (profile, phrase clip, voice mode, fallback reason).

    Mode: RECORDED (owner's own phrase + phone voice for details), SYNTHESIZED (consented custom voice),
    or FALLBACK (alarm tone + the phone's ordinary voice, clearly labelled).
    """
    chosen_id = (settings_row.category_profiles or {}).get(category)
    candidates = [pid for pid in (chosen_id, settings_row.default_profile_id) if pid]
    reason = None
    for pid in candidates:
        profile = profiles.get(pid)
        if not profile:
            reason = "The chosen voice is switched off or its consent was withdrawn"
            continue
        if _synth_ready(profile):
            return profile, latest_phrase(profile, category), "SYNTHESIZED", None
        clip = latest_phrase(profile, category)
        if clip:
            return profile, clip, "RECORDED", None
        reason = f"{profile.display_name} hasn't recorded a {CATEGORY_LABEL[category].lower()} phrase yet"
    if not candidates:
        reason = "No family voice chosen for this reminder"
    return None, None, "FALLBACK", reason


# ─── Messages ────────────────────────────────────────────────────

def compose(category: str, addr: str, local_dt: datetime.datetime, **info) -> Tuple[str, str, Optional[str]]:
    """Return (notification title, full spoken message, variable details for the phone voice)."""
    time_label = _time_label(local_dt)
    if category == "MEDICATION":
        name, dosage = info["name"], info.get("dosage") or ""
        full = f"{addr}, it's time for your {_period(local_dt.hour)} medicine — {name}{', ' + dosage if dosage else ''}. Please take it!"
        detail = f"{name}{', ' + dosage if dosage else ''}. {time_label}."
        return f"Time for {name}", full, detail
    if category == "APPOINTMENT":
        doctor, at = info["doctor"], info["appointment_time"]
        where = f" at {info['location']}" if info.get("location") else ""
        full = f"{addr}, you have an appointment with {doctor} at {at}{where}. Please get ready."
        return f"Appointment with {doctor} at {at}", full, f"{doctor}, {at}{where}."
    if category == "FAMILY_REMINDER":
        title = info["title"]
        full = f"{addr}, a reminder from the family: {title}."
        return title, full, f"{title}."
    full = f"{addr}, how are you feeling today? Tap I'm okay so the family knows."
    return "How are you today?", full, None


def cache_key(profile_id: str, text: str) -> str:
    return hashlib.sha256(f"{profile_id}|{text}".encode()).hexdigest()[:40]


# ─── Plan ────────────────────────────────────────────────────────

def _expand_family_reminder(rem: models.FamilyReminder, start: datetime.datetime, end: datetime.datetime) -> List[datetime.datetime]:
    if rem.repeat == "NONE":
        return [rem.due_at] if start <= rem.due_at < end and not rem.completed_at else []
    step = datetime.timedelta(days=1 if rem.repeat == "DAILY" else 7)
    when = rem.due_at
    if when < start:
        skips = int((start - when) / step)
        when = when + step * skips
        while when < start:
            when += step
    out = []
    while when < end and len(out) < 30:
        out.append(when)
        when += step
    return out


def build_plan(db: Session, family_id: str, parent: models.User, hours: int = 48, now: Optional[datetime.datetime] = None) -> Dict:
    now = now or utcnow()
    end = now + datetime.timedelta(hours=hours)
    row = get_settings(db, family_id, parent.id)
    conf = settings_dict(row)
    profiles = usable_profiles(db, family_id)
    first = parent.name.split()[0] if parent.name else "there"
    items: List[Dict] = []

    def add(category: str, key: str, due: datetime.datetime, info: Dict, completion: Dict, already_done: bool = False):
        if not conf["category_enabled"].get(category, False):
            return
        profile, clip, mode, reason = resolve_voice(row, profiles, category)
        addr = (profile.address_term if profile and profile.address_term else f"{first} ji")
        local_dt = to_local(due)
        title, full, detail = compose(category, addr, local_dt, **info)
        speech = {
            "mode": mode if conf["enabled"] else "FALLBACK",
            "profile_id": profile.id if profile else None,
            "profile_name": profile.display_name if profile else None,
            "phrase_clip_id": clip.id if clip and conf["enabled"] else None,
            "phrase_transcript": clip.transcript if clip and conf["enabled"] else None,
            "device_speech_text": detail if mode == "RECORDED" else full,
            "full_text": full,
            "render_available": bool(conf["enabled"] and mode == "SYNTHESIZED"),
            "fallback_reason": (reason if conf["enabled"] else "Voice reminders are turned off"),
        }
        if speech["mode"] == "FALLBACK":
            speech["device_speech_text"] = full
            speech["phrase_clip_id"] = None
        items.append(
            {
                "key": key,
                "category": category,
                "due_at": due,
                "local_time": _time_label(local_dt),
                "title": title,
                "body": full,
                "speech": speech,
                "completion": completion,
                "already_done": already_done,
            }
        )

    # Medicines: every dose time in the window that hasn't been taken or skipped yet.
    meds = (
        db.query(models.Medication)
        .filter(models.Medication.family_id == family_id, models.Medication.is_active == True)  # noqa: E712
        .all()
    )
    done_events = (
        db.query(models.MedicationEvent)
        .filter(
            models.MedicationEvent.family_id == family_id,
            models.MedicationEvent.scheduled_time >= now - datetime.timedelta(hours=2),
            models.MedicationEvent.scheduled_time < end + datetime.timedelta(hours=2),
            models.MedicationEvent.status.in_(
                [models.MedicationEventStatus.TAKEN.value, models.MedicationEventStatus.SKIPPED.value]
            ),
        )
        .all()
    )
    local_start = to_local(now).date()
    days = (end - now).days + 2
    for med in meds:
        for offset in range(days):
            day = local_start + datetime.timedelta(days=offset)
            for hhmm in medication_times(med.reminder_times, med.schedule):
                h, m = (int(x) for x in hhmm.split(":"))
                due = local_to_utc_naive(datetime.datetime(day.year, day.month, day.day, h, m, tzinfo=LOCAL_TZ))
                if not (now - datetime.timedelta(minutes=1) <= due < end):
                    continue
                done = any(
                    e.medication_id == med.id and abs((e.scheduled_time - due).total_seconds()) < 90 * 60 for e in done_events
                )
                add(
                    "MEDICATION",
                    f"MEDICATION:{med.id}:{day.isoformat()}T{hhmm}",
                    due,
                    {"name": med.name, "dosage": med.dosage},
                    {"type": "MEDICATION_DOSE", "medication_id": med.id, "slot_time": due.isoformat() + "Z"},
                    already_done=done,
                )

    # Appointments: a reminder two hours before each upcoming visit.
    appts = (
        db.query(models.Appointment)
        .filter(
            models.Appointment.family_id == family_id,
            models.Appointment.status.in_([models.AppointmentStatus.UPCOMING.value, models.AppointmentStatus.CONFIRMED.value]),
            models.Appointment.date > now,
            models.Appointment.date < end + APPOINTMENT_LEAD,
        )
        .all()
    )
    for appt in appts:
        due = max(appt.date - APPOINTMENT_LEAD, now)
        if due >= end:
            continue
        add(
            "APPOINTMENT",
            f"APPOINTMENT:{appt.id}:{appt.date.isoformat()}",
            due,
            {"doctor": appt.doctor_name, "appointment_time": _time_label(to_local(appt.date)), "location": appt.location},
            {"type": "APPOINTMENT", "appointment_id": appt.id},
        )

    # Family reminders set by children and relatives.
    rems = (
        db.query(models.FamilyReminder)
        .filter(models.FamilyReminder.family_id == family_id, models.FamilyReminder.is_active == True)  # noqa: E712
        .all()
    )
    for rem in rems:
        for due in _expand_family_reminder(rem, now - datetime.timedelta(minutes=1), end):
            add(
                "FAMILY_REMINDER",
                f"FAMILY_REMINDER:{rem.id}:{due.isoformat()}",
                due,
                {"title": rem.title},
                {"type": "REMINDER", "reminder_id": rem.id},
            )

    # Optional daily check-in nudge.
    h, m = (int(x) for x in CHECK_IN_TIME.split(":"))
    for offset in range(days):
        day = local_start + datetime.timedelta(days=offset)
        due = local_to_utc_naive(datetime.datetime(day.year, day.month, day.day, h, m, tzinfo=LOCAL_TZ))
        if now <= due < end:
            add("CHECK_IN", f"CHECK_IN:{day.isoformat()}", due, {}, {"type": "CHECK_IN"})

    items.sort(key=lambda i: i["due_at"])
    return {
        "generated_at": now,
        "valid_until": end,
        "timezone": str(LOCAL_TZ),
        "settings": conf,
        "synthesis_available": voice_synthesis.available(),
        "items": items,
    }
