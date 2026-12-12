"""Soft "Active today" signal: any interaction by a parent (opening the app, replying, marking a dose,
logging a reading) counts. It reassures children without GPS or any other tracking."""
import datetime
from typing import Optional

from sqlalchemy.orm import Session

import models
from timeutil import to_local, utcnow

HEARTBEAT_MIN_INTERVAL = datetime.timedelta(minutes=5)


def touch(db: Session, family_id: str, user: Optional[models.User], label: str, commit: bool = True) -> None:
    """Record that a parent did something. Cheap and safe to call from any parent action."""
    if not user or user.role != models.UserRole.PARENT.value:
        return
    profile = (
        db.query(models.ParentProfile)
        .filter(models.ParentProfile.family_id == family_id, models.ParentProfile.user_id == user.id)
        .first()
    )
    if profile is None:
        profile = models.ParentProfile(family_id=family_id, user_id=user.id)
        db.add(profile)
    now = utcnow()
    # "Opened the app" must never overwrite a more meaningful recent action.
    if label == "Opened DOR" and profile.last_active_at and now - profile.last_active_at < HEARTBEAT_MIN_INTERVAL:
        return
    profile.last_active_at = now
    profile.last_activity = label[:120]
    if commit:
        db.commit()


def summary(db: Session, family_id: str) -> Optional[dict]:
    profile = (
        db.query(models.ParentProfile)
        .filter(models.ParentProfile.family_id == family_id)
        .order_by(models.ParentProfile.last_active_at.desc().nullslast())
        .first()
    )
    if not profile or not profile.last_active_at:
        return None
    today = to_local(utcnow()).date()
    return {
        "active_today": to_local(profile.last_active_at).date() == today,
        "last_active_at": profile.last_active_at.replace(microsecond=0).isoformat() + "Z",
        "last_activity": profile.last_activity,
    }
