"""Timeline writer shared by routes, AI tools and background jobs."""
from typing import Optional

from sqlalchemy.orm import Session

import events
import models


def add_timeline_event(
    db: Session,
    family_id: str,
    event_type: str,
    title: str,
    description: Optional[str] = None,
    severity: str = "INFO",
    actor_id: Optional[str] = None,
    commit: bool = True,
    publish: bool = True,
) -> models.TimelineEvent:
    event = models.TimelineEvent(
        family_id=family_id,
        event_type=event_type.upper(),
        title=title,
        description=description,
        severity=severity,
        actor_id=actor_id,
    )
    db.add(event)
    if commit:
        db.commit()
        db.refresh(event)
    if publish:
        events.publish(
            family_id,
            events.TIMELINE_EVENT,
            {"event_type": event.event_type, "title": title, "severity": severity},
        )
    return event
