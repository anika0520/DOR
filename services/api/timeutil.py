"""Timezone and medication-schedule helpers.

The database stores naive UTC datetimes. Dose schedules are expressed in the family's
local time (Asia/Kolkata by default), so every scheduling decision converts at the edge.
"""
import datetime
import re
from typing import List, Tuple
from zoneinfo import ZoneInfo

from config import settings

LOCAL_TZ = ZoneInfo(settings.timezone)
UTC = datetime.timezone.utc


def utcnow() -> datetime.datetime:
    return datetime.datetime.utcnow()


def to_local(dt_utc: datetime.datetime) -> datetime.datetime:
    """Naive-UTC -> aware local datetime."""
    return dt_utc.replace(tzinfo=UTC).astimezone(LOCAL_TZ)


def local_to_utc_naive(local_dt: datetime.datetime) -> datetime.datetime:
    """Aware (or naive-local) datetime -> naive UTC."""
    if local_dt.tzinfo is None:
        local_dt = local_dt.replace(tzinfo=LOCAL_TZ)
    return local_dt.astimezone(UTC).replace(tzinfo=None)


def local_day_bounds_utc(now_utc: datetime.datetime = None) -> Tuple[datetime.datetime, datetime.datetime]:
    """Start/end (naive UTC) of the current local calendar day."""
    now_utc = now_utc or utcnow()
    local = to_local(now_utc)
    start_local = datetime.datetime(local.year, local.month, local.day, tzinfo=LOCAL_TZ)
    end_local = start_local + datetime.timedelta(days=1)
    return (
        start_local.astimezone(UTC).replace(tzinfo=None),
        end_local.astimezone(UTC).replace(tzinfo=None),
    )


def local_date_str(now_utc: datetime.datetime = None) -> str:
    return to_local(now_utc or utcnow()).date().isoformat()


def format_local(dt_utc: datetime.datetime, fmt: str = "%I:%M %p") -> str:
    return to_local(dt_utc).strftime(fmt)


# ─── Medication schedule parsing ─────────────────────────────────

_TIME_RE = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")
_DOSE_PATTERN_RE = re.compile(r"\b([01])\s*[-–]\s*([01])\s*[-–]\s*([01])\b")


def parse_reminder_times(value: str) -> List[str]:
    """Normalise '8:00, 21:30' into ['08:00', '21:30']; invalid entries are dropped."""
    times = []
    for part in (value or "").split(","):
        part = part.strip()
        m = _TIME_RE.match(part)
        if m:
            times.append(f"{int(m.group(1)):02d}:{m.group(2)}")
    return sorted(set(times))


def medication_times(reminder_times: str, schedule: str) -> List[str]:
    """Return local HH:MM dose times for a medication.

    Explicit reminder_times win; otherwise the free-text schedule is interpreted
    (Morning / Afternoon / Evening / Night, 1-0-1 patterns, twice/thrice daily).
    """
    explicit = parse_reminder_times(reminder_times or "")
    if explicit:
        return explicit

    text = (schedule or "").lower()
    times = set()

    pattern = _DOSE_PATTERN_RE.search(text)
    if pattern:
        for flag, slot in zip(pattern.groups(), ("08:00", "14:00", "21:00")):
            if flag == "1":
                times.add(slot)
    if "morning" in text or "subah" in text or "breakfast" in text:
        times.add("08:00")
    if "afternoon" in text or "lunch" in text or "dopahar" in text:
        times.add("14:00")
    if "evening" in text or "shaam" in text:
        times.add("18:00")
    if "night" in text or "dinner" in text or "bedtime" in text or "raat" in text:
        times.add("21:00")
    if not times:
        if "thrice" in text or "three times" in text or "tds" in text:
            times.update({"08:00", "14:00", "21:00"})
        elif "twice" in text or "two times" in text or "bd" in text.split():
            times.update({"08:00", "21:00"})
        else:
            times.add("08:00")
    return sorted(times)
