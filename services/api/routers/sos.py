from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException

import domain
import models
import schemas
from deps import FamilyContext, family_ctx

router = APIRouter(tags=["sos"])


def _find_alert(ctx: FamilyContext, alert_id: str) -> models.SOSAlert:
    alert = (
        ctx.db.query(models.SOSAlert)
        .filter(models.SOSAlert.id == alert_id, models.SOSAlert.family_id == ctx.family_id)
        .first()
    )
    if not alert:
        raise HTTPException(status_code=404, detail="SOS alert not found")
    return alert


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
    )
    return {
        "message": "SOS alert broadcasted to family members successfully",
        "alert_id": alert.id,
        "status": alert.status,
    }


@router.get("/family/{family_id}/sos/active", response_model=List[schemas.SOSAlertResponse])
def get_active_sos(ctx: FamilyContext = Depends(family_ctx)):
    return (
        ctx.db.query(models.SOSAlert)
        .filter(
            models.SOSAlert.family_id == ctx.family_id,
            models.SOSAlert.status.in_([models.SOSStatus.ACTIVE.value, models.SOSStatus.ACKNOWLEDGED.value]),
        )
        .order_by(models.SOSAlert.created_at.desc())
        .all()
    )


@router.post("/family/{family_id}/sos/{alert_id}/acknowledge")
def acknowledge_sos(alert_id: str, ctx: FamilyContext = Depends(family_ctx)):
    alert = _find_alert(ctx, alert_id)
    if alert.status == models.SOSStatus.RESOLVED.value:
        raise HTTPException(status_code=409, detail="This alert is already resolved")
    domain.acknowledge_sos(ctx.db, alert, ctx.user_id)
    return {"message": "SOS acknowledged", "status": alert.status}


@router.post("/family/{family_id}/sos/{alert_id}/resolve")
def resolve_sos(alert_id: str, req: schemas.SOSResolveRequest, ctx: FamilyContext = Depends(family_ctx)):
    alert = _find_alert(ctx, alert_id)
    domain.resolve_sos(ctx.db, alert, ctx.user_id, req.resolution_notes)
    return {"message": "SOS resolved", "status": alert.status}
