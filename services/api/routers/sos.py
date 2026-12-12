"""Emergency SOS: a stateful incident with an append-only update log.

CREATED (ACTIVE) -> ACKNOWLEDGED -> RESPONDER_ASSIGNED -> IN_PROGRESS -> RESOLVED | CANCELLED
"""
from contextlib import contextmanager
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

import domain
import models
import schemas
from deps import FamilyContext, family_ctx

router = APIRouter(tags=["sos"])


@contextmanager
def _domain_errors():
    try:
        yield
    except domain.SOSTransitionError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


def _find_alert(ctx: FamilyContext, alert_id: str) -> models.SOSAlert:
    alert = (
        ctx.db.query(models.SOSAlert)
        .filter(models.SOSAlert.id == alert_id, models.SOSAlert.family_id == ctx.family_id)
        .first()
    )
    if not alert:
        raise HTTPException(status_code=404, detail="SOS alert not found")
    return alert


def _names(ctx: FamilyContext) -> Dict[str, str]:
    rows = (
        ctx.db.query(models.User.id, models.User.name)
        .join(models.FamilyMember, models.FamilyMember.user_id == models.User.id)
        .filter(models.FamilyMember.family_id == ctx.family_id)
        .all()
    )
    return {uid: name for uid, name in rows}


def to_response(alert: models.SOSAlert, names: Dict[str, str], with_updates: bool = True) -> schemas.SOSAlertResponse:
    data = schemas.SOSAlertResponse.model_validate(alert, from_attributes=True).model_dump()
    data["triggered_by_name"] = names.get(alert.triggered_by or "")
    data["status_label"] = domain.SOS_STATUS_LABEL.get(alert.status, alert.status)
    data["updates"] = (
        [
            schemas.SOSUpdateResponse(
                id=u.id,
                kind=u.kind,
                status=u.status,
                message=u.message,
                actor_id=u.actor_id,
                actor_name=names.get(u.actor_id or ""),
                created_at=u.created_at,
            )
            for u in alert.updates
        ]
        if with_updates
        else []
    )
    return schemas.SOSAlertResponse(**data)


def _triggering_user_id(ctx: FamilyContext, requested: Optional[str]) -> Optional[str]:
    if ctx.user:
        return ctx.user.id
    member = None
    if requested:
        member = (
            ctx.db.query(models.FamilyMember)
            .filter(models.FamilyMember.family_id == ctx.family_id, models.FamilyMember.user_id == requested)
            .first()
        )
    if member:
        return requested
    parents = domain.family_parents(ctx.db, ctx.family_id)
    return parents[0].id if parents else None


@router.post("/family/{family_id}/sos")
def trigger_sos(req: schemas.SOSAlertRequest, ctx: FamilyContext = Depends(family_ctx)):
    alert = domain.raise_sos(
        ctx.db,
        ctx.family_id,
        _triggering_user_id(ctx, req.user_id),
        note=req.note,
        latitude=req.latitude,
        longitude=req.longitude,
        source=(req.source or "DASHBOARD").upper(),
        category=req.category.value,
        is_drill=req.is_drill,
        share_location=req.share_location,
    )
    duplicate = bool(getattr(alert, "is_duplicate", False))
    if duplicate:
        message = "Your SOS is already active. Your family has been notified."
    elif alert.is_drill:
        message = "Practice drill started. Only DOR family members are notified; no SMS or calls are made."
    else:
        message = "SOS alert sent to your family and trusted contacts."
    return {
        "message": message,
        "alert_id": alert.id,
        "status": alert.status,
        "duplicate": duplicate,
        "is_drill": alert.is_drill,
        "location_shared": alert.location_shared,
    }


@router.get("/family/{family_id}/sos/active", response_model=List[schemas.SOSAlertResponse])
def get_active_sos(ctx: FamilyContext = Depends(family_ctx)):
    rows = (
        ctx.db.query(models.SOSAlert)
        .filter(models.SOSAlert.family_id == ctx.family_id, models.SOSAlert.status.in_(models.SOS_OPEN_STATUSES))
        .order_by(models.SOSAlert.created_at.desc())
        .all()
    )
    names = _names(ctx)
    return [to_response(a, names) for a in rows]


@router.get("/family/{family_id}/sos/history", response_model=List[schemas.SOSAlertResponse])
def sos_history(limit: int = Query(20, ge=1, le=100), ctx: FamilyContext = Depends(family_ctx)):
    rows = (
        ctx.db.query(models.SOSAlert)
        .filter(models.SOSAlert.family_id == ctx.family_id)
        .order_by(models.SOSAlert.created_at.desc())
        .limit(limit)
        .all()
    )
    names = _names(ctx)
    return [to_response(a, names, with_updates=False) for a in rows]


@router.get("/family/{family_id}/sos/{alert_id}", response_model=schemas.SOSAlertResponse)
def get_sos(alert_id: str, ctx: FamilyContext = Depends(family_ctx)):
    return to_response(_find_alert(ctx, alert_id), _names(ctx))


@router.post("/family/{family_id}/sos/{alert_id}/acknowledge")
def acknowledge_sos(alert_id: str, ctx: FamilyContext = Depends(family_ctx)):
    alert = _find_alert(ctx, alert_id)
    with _domain_errors():
        domain.acknowledge_sos(ctx.db, alert, ctx.user_id)
    return {"message": "SOS acknowledged", "status": alert.status}


@router.post("/family/{family_id}/sos/{alert_id}/assign", response_model=schemas.SOSAlertResponse)
def assign_responder(alert_id: str, req: schemas.SOSAssignRequest, ctx: FamilyContext = Depends(family_ctx)):
    alert = _find_alert(ctx, alert_id)
    with _domain_errors():
        domain.assign_sos_responder(ctx.db, alert, ctx.user_id, contact_id=req.contact_id, responder_user_id=req.user_id, note=req.note)
    ctx.db.refresh(alert)
    return to_response(alert, _names(ctx))


@router.post("/family/{family_id}/sos/{alert_id}/start", response_model=schemas.SOSAlertResponse)
def start_response(alert_id: str, req: schemas.SOSStartRequest, ctx: FamilyContext = Depends(family_ctx)):
    alert = _find_alert(ctx, alert_id)
    with _domain_errors():
        domain.start_sos_response(ctx.db, alert, ctx.user_id, req.note)
    ctx.db.refresh(alert)
    return to_response(alert, _names(ctx))


@router.post("/family/{family_id}/sos/{alert_id}/notes", response_model=schemas.SOSAlertResponse)
def add_note(alert_id: str, req: schemas.SOSNoteRequest, ctx: FamilyContext = Depends(family_ctx)):
    alert = _find_alert(ctx, alert_id)
    with _domain_errors():
        domain.add_sos_note(ctx.db, alert, ctx.user_id, req.note.strip())
    ctx.db.refresh(alert)
    return to_response(alert, _names(ctx))


@router.post("/family/{family_id}/sos/{alert_id}/resolve")
def resolve_sos(alert_id: str, req: schemas.SOSResolveRequest, ctx: FamilyContext = Depends(family_ctx)):
    alert = _find_alert(ctx, alert_id)
    with _domain_errors():
        domain.resolve_sos(ctx.db, alert, ctx.user_id, req.resolution_notes)
    return {"message": "SOS resolved", "status": alert.status}


@router.post("/family/{family_id}/sos/{alert_id}/cancel")
def cancel_sos(alert_id: str, req: schemas.SOSResolveRequest, ctx: FamilyContext = Depends(family_ctx)):
    alert = _find_alert(ctx, alert_id)
    with _domain_errors():
        domain.cancel_sos(ctx.db, alert, ctx.user_id, req.resolution_notes)
    return {"message": "SOS cancelled", "status": alert.status}
