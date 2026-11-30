"""In-app notification inbox + push fan-out."""
from typing import Dict, Iterable, List, Optional

from sqlalchemy.orm import Session

import events
import models
from notifications.push import PushMessage, send_push_to_users
from runtime import dispatch_background


def family_user_ids(
    db: Session,
    family_id: str,
    role: Optional[str] = None,
    exclude: Optional[Iterable[str]] = None,
) -> List[str]:
    query = (
        db.query(models.User.id)
        .join(models.FamilyMember, models.FamilyMember.user_id == models.User.id)
        .filter(models.FamilyMember.family_id == family_id)
    )
    if role:
        query = query.filter(models.User.role == role)
    skip = set(exclude or [])
    return [row[0] for row in query.all() if row[0] not in skip]


def notify_users(
    db: Session,
    family_id: str,
    user_ids: Iterable[str],
    kind: str,
    title: str,
    body: Optional[str] = None,
    severity: str = "INFO",
    high_priority: bool = False,
    push: bool = True,
    data: Optional[Dict[str, str]] = None,
) -> List[models.Notification]:
    recipients = list(dict.fromkeys(u for u in user_ids if u))
    if not recipients:
        return []

    rows = [
        models.Notification(
            family_id=family_id, user_id=uid, kind=kind, title=title, body=body, severity=severity
        )
        for uid in recipients
    ]
    db.add_all(rows)
    db.commit()

    for row in rows:
        events.publish(
            family_id,
            events.NOTIFICATION,
            {"user_id": row.user_id, "kind": kind, "title": title, "body": body, "severity": severity},
        )

    if push:
        payload = {"kind": kind, "family_id": family_id, **(data or {})}
        dispatch_background(
            send_push_to_users,
            recipients,
            PushMessage(title=title, body=body or "", data=payload, high_priority=high_priority),
        )
    return rows
