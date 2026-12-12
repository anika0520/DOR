import datetime
import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

import auth
import domain
import events
import activity
import models
import schemas
import vitals
from config import settings
from database import get_db
from deps import FamilyContext, family_ctx, has_module_access
from timeline import add_timeline_event

logger = logging.getLogger("dor.family")
router = APIRouter(tags=["family"])


def _acting_user_id(req_user_id: Optional[str], current_user: Optional[models.User], db: Session) -> Optional[str]:
    """Identity for create/join. Authenticated callers always act as themselves."""
    if current_user:
        return current_user.id
    if settings.require_auth:
        raise HTTPException(status_code=401, detail="Authorization header missing")
    if req_user_id and db.query(models.User.id).filter(models.User.id == req_user_id).first():
        return req_user_id
    child = db.query(models.User).filter(models.User.role == models.UserRole.CHILD.value).first()
    return child.id if child else None


@router.post("/family/create")
def create_family(
    req: schemas.CreateFamilyRequest,
    current_user: Optional[models.User] = Depends(auth.get_optional_current_user),
    db: Session = Depends(get_db),
):
    user_id = _acting_user_id(req.user_id, current_user, db)

    for _ in range(5):
        code = domain.generate_invite_code()
        if not db.query(models.Family.id).filter(models.Family.invite_code == code).first():
            break
    family = models.Family(name=req.name.strip(), city=req.city, invite_code=code, created_by=user_id)
    db.add(family)
    db.commit()
    db.refresh(family)

    if user_id:
        db.add(models.FamilyMember(family_id=family.id, user_id=user_id))
        db.commit()

    return {
        "message": "Family created successfully",
        "family_id": family.id,
        "family_name": family.name,
        "invite_code": code,
    }


@router.post("/family/join")
def join_family(
    req: schemas.JoinFamilyRequest,
    current_user: Optional[models.User] = Depends(auth.get_optional_current_user),
    db: Session = Depends(get_db),
):
    code = req.invite_code.strip().upper()
    family = db.query(models.Family).filter(models.Family.invite_code == code).first()
    if not family:
        raise HTTPException(status_code=404, detail="Invalid invite code. Please check and try again.")

    user_id = _acting_user_id(req.user_id, current_user, db)
    if user_id:
        existing = (
            db.query(models.FamilyMember)
            .filter(models.FamilyMember.family_id == family.id, models.FamilyMember.user_id == user_id)
            .first()
        )
        if not existing:
            db.add(models.FamilyMember(family_id=family.id, user_id=user_id))
            db.commit()
            user = db.query(models.User).filter(models.User.id == user_id).first()
            add_timeline_event(
                db, family.id, "CHECK_IN", f"{user.name if user else 'A new member'} joined the family", None, "INFO", user_id
            )

    return {"message": "Joined family successfully", "family_id": family.id, "family_name": family.name}


@router.get("/family/{family_id}", response_model=schemas.FamilyResponse)
def get_family_details(ctx: FamilyContext = Depends(family_ctx)):
    family = ctx.db.query(models.Family).filter(models.Family.id == ctx.family_id).first()
    if not family:
        raise HTTPException(status_code=404, detail="Family not found")
    return family


@router.get("/family/{family_id}/members", response_model=List[schemas.FamilyMemberResponse])
def get_members(ctx: FamilyContext = Depends(family_ctx)):
    rows = (
        ctx.db.query(models.User)
        .join(models.FamilyMember, models.FamilyMember.user_id == models.User.id)
        .filter(models.FamilyMember.family_id == ctx.family_id)
        .order_by(models.FamilyMember.joined_at.asc())
        .all()
    )
    return [schemas.FamilyMemberResponse(user_id=u.id, name=u.name, phone=u.phone, role=u.role) for u in rows]


# ─── Pulse & timeline ────────────────────────────────────────────

@router.get("/family/{family_id}/pulse", response_model=schemas.PulseResponse)
def get_pulse(ctx: FamilyContext = Depends(family_ctx)):
    pulse = domain.compute_pulse(ctx.db, ctx.family_id)
    # Respect parent-controlled privacy without breaking the dashboard layout
    can_meds = has_module_access(ctx.db, ctx.family_id, ctx.user, models.PermissionModule.MEDICATIONS)
    can_health = has_module_access(ctx.db, ctx.family_id, ctx.user, models.PermissionModule.HEALTH)
    can_home = has_module_access(ctx.db, ctx.family_id, ctx.user, models.PermissionModule.FINANCIAL)
    if not can_meds:
        pulse.medication = "Private"
        pulse.medication_detail = "Sharing paused by parent"
        if pulse.needs_attention and pulse.needs_attention.get("type") in ("MEDICATION", "REFILL"):
            pulse.needs_attention = None
    if not can_health:
        pulse.appointments = "Private"
        pulse.appointment_detail = "Sharing paused by parent"
    if not can_home:
        pulse.home = "Private"
        pulse.home_detail = "Sharing paused by parent"
        if pulse.needs_attention and pulse.needs_attention.get("type") == "HOME":
            pulse.needs_attention = None
    # Soft "active today": no location, no durations, just whether a parent interacted with DOR today.
    if can_meds or can_health or can_home:
        pulse.activity = activity.summary(ctx.db, ctx.family_id)
    if can_health:
        pulse.vitals_alerts = vitals.summarise(ctx.db, ctx.family_id)["alerts"]
    return domain.compose_story(ctx.db, ctx.family_id, ctx.user, pulse, can_meds, can_health, can_home)


@router.get("/family/{family_id}/timeline", response_model=List[schemas.TimelineEventResponse])
def get_timeline(
    event_type: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=100),
    before: Optional[datetime.datetime] = Query(None, description="Cursor: only events older than this timestamp"),
    before_id: Optional[str] = Query(None, description="Tie-breaker for events sharing the cursor timestamp"),
    ctx: FamilyContext = Depends(family_ctx),
):
    query = ctx.db.query(models.TimelineEvent).filter(models.TimelineEvent.family_id == ctx.family_id)
    if before is not None:
        cursor = before.astimezone(datetime.timezone.utc).replace(tzinfo=None) if before.tzinfo else before
        if before_id:
            query = query.filter(
                or_(
                    models.TimelineEvent.timestamp < cursor,
                    and_(models.TimelineEvent.timestamp == cursor, models.TimelineEvent.id < before_id),
                )
            )
        else:
            query = query.filter(models.TimelineEvent.timestamp < cursor)
    if event_type:
        query = query.filter(models.TimelineEvent.event_type == event_type.upper())
    if not has_module_access(ctx.db, ctx.family_id, ctx.user, models.PermissionModule.MEDICATIONS):
        query = query.filter(models.TimelineEvent.event_type != "MEDICATION")
    if not has_module_access(ctx.db, ctx.family_id, ctx.user, models.PermissionModule.LOCATION):
        query = query.filter(models.TimelineEvent.event_type != "LOCATION")
    if not has_module_access(ctx.db, ctx.family_id, ctx.user, models.PermissionModule.HEALTH):
        query = query.filter(models.TimelineEvent.event_type != "HEALTH")
    return query.order_by(models.TimelineEvent.timestamp.desc(), models.TimelineEvent.id.desc()).limit(limit).all()


@router.post("/family/{family_id}/timeline", response_model=schemas.TimelineEventResponse)
def add_timeline(req: schemas.TimelineEventCreate, ctx: FamilyContext = Depends(family_ctx)):
    event_type = req.event_type.upper()
    if event_type == "CHECK_IN":
        return _timeline_checkin(ctx, req)
    return add_timeline_event(
        ctx.db, ctx.family_id, event_type, req.title, req.description, req.severity, ctx.user_id
    )


def _timeline_checkin(ctx: FamilyContext, req: schemas.TimelineEventCreate) -> models.TimelineEvent:
    event = add_timeline_event(
        ctx.db, ctx.family_id, "CHECK_IN", req.title, req.description, req.severity, ctx.user_id, publish=False
    )
    events.publish(ctx.family_id, events.CHECK_IN, {"actor_id": ctx.user_id, "title": req.title})
    return event


@router.post("/family/{family_id}/checkins", response_model=schemas.TimelineEventResponse)
def create_checkin(req: schemas.CheckInRequest, ctx: FamilyContext = Depends(family_ctx)):
    """One-tap 'I'm okay' wellbeing check-in (mobile and dashboard)."""
    result = domain.record_checkin(ctx.db, ctx.family_id, ctx.user, req.mood, req.note)
    activity.touch(ctx.db, ctx.family_id, ctx.user, "Checked in")
    return result


# ─── Briefing & notifications ────────────────────────────────────

@router.get("/family/{family_id}/briefing/latest", response_model=Optional[schemas.BriefingResponse])
def latest_briefing(ctx: FamilyContext = Depends(family_ctx)):
    return (
        ctx.db.query(models.DailyBriefing)
        .filter(models.DailyBriefing.family_id == ctx.family_id)
        .order_by(models.DailyBriefing.briefing_date.desc())
        .first()
    )


@router.post("/family/{family_id}/briefing/generate", response_model=schemas.BriefingResponse)
def generate_briefing(ctx: FamilyContext = Depends(family_ctx)):
    import jobs

    return jobs.generate_daily_briefing(ctx.db, ctx.family_id)


@router.get("/family/{family_id}/notifications", response_model=List[schemas.NotificationResponse])
def list_notifications(
    unread_only: bool = False,
    limit: int = Query(30, ge=1, le=100),
    ctx: FamilyContext = Depends(family_ctx),
):
    if not ctx.user:
        return []
    query = ctx.db.query(models.Notification).filter(
        models.Notification.family_id == ctx.family_id, models.Notification.user_id == ctx.user.id
    )
    if unread_only:
        query = query.filter(models.Notification.is_read == False)  # noqa: E712
    return query.order_by(models.Notification.created_at.desc()).limit(limit).all()


@router.post("/family/{family_id}/notifications/read", status_code=204)
def mark_notifications_read(ctx: FamilyContext = Depends(family_ctx)):
    if ctx.user:
        ctx.db.query(models.Notification).filter(
            models.Notification.family_id == ctx.family_id,
            models.Notification.user_id == ctx.user.id,
            models.Notification.is_read == False,  # noqa: E712
        ).update({"is_read": True})
        ctx.db.commit()
