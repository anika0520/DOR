from typing import Dict, List

from fastapi import APIRouter, Depends, HTTPException, Query

import events
import models
import schemas
from deps import FamilyContext, family_ctx

router = APIRouter(tags=["privacy"])

MODULES = [m.value for m in models.PermissionModule]


def _require_parent(ctx: FamilyContext) -> models.User:
    if not ctx.user:
        raise HTTPException(status_code=401, detail="Sign in to manage privacy settings")
    if ctx.user.role != models.UserRole.PARENT.value:
        raise HTTPException(status_code=403, detail="Only parents can change what the family can see")
    return ctx.user


def _others(ctx: FamilyContext, me: models.User) -> List[models.User]:
    return (
        ctx.db.query(models.User)
        .join(models.FamilyMember, models.FamilyMember.user_id == models.User.id)
        .filter(models.FamilyMember.family_id == ctx.family_id, models.User.id != me.id)
        .order_by(models.FamilyMember.joined_at.asc())
        .all()
    )


def _matrix_for(ctx: FamilyContext, grantor: models.User, grantees: List[models.User]) -> List[schemas.PrivacyGrantee]:
    rows = (
        ctx.db.query(models.PermissionMatrix)
        .filter(
            models.PermissionMatrix.grantor_id == grantor.id,
            models.PermissionMatrix.grantee_id.in_([g.id for g in grantees] or [""]),
        )
        .all()
    )
    index: Dict[tuple, models.PermissionMatrix] = {(r.grantee_id, r.module): r for r in rows}
    result = []
    for grantee in grantees:
        perms = []
        for module in MODULES:
            row = index.get((grantee.id, module))
            perms.append(
                schemas.PermissionResponse(
                    id=row.id if row else None,
                    grantor_id=grantor.id,
                    grantee_id=grantee.id,
                    module=module,
                    can_view=row.can_view if row else True,
                    can_edit=row.can_edit if row else True,
                    is_paused=row.is_paused if row else False,
                )
            )
        result.append(schemas.PrivacyGrantee(user_id=grantee.id, name=grantee.name, role=grantee.role, permissions=perms))
    return result


@router.get("/family/{family_id}/privacy", response_model=schemas.PrivacyMatrixResponse)
def get_privacy_matrix(ctx: FamilyContext = Depends(family_ctx)):
    """The caller's consent matrix: what each other family member may see about them."""
    me = _require_parent(ctx)
    return schemas.PrivacyMatrixResponse(
        grantor_id=me.id,
        grantor_name=me.name,
        modules=MODULES,
        grantees=_matrix_for(ctx, me, _others(ctx, me)),
    )


@router.get("/family/{family_id}/privacy/shared-with-me")
def shared_with_me(ctx: FamilyContext = Depends(family_ctx)):
    """What each parent currently shares with the caller."""
    if not ctx.user:
        raise HTTPException(status_code=401, detail="Sign in to view privacy settings")
    parents = (
        ctx.db.query(models.User)
        .join(models.FamilyMember, models.FamilyMember.user_id == models.User.id)
        .filter(
            models.FamilyMember.family_id == ctx.family_id,
            models.User.role == models.UserRole.PARENT.value,
            models.User.id != ctx.user.id,
        )
        .all()
    )
    return [
        {
            "grantor_id": p.id,
            "grantor_name": p.name,
            "permissions": [g.permissions for g in _matrix_for(ctx, p, [ctx.user])][0],
        }
        for p in parents
    ]


@router.put("/family/{family_id}/privacy", response_model=schemas.PermissionResponse)
def update_permission(req: schemas.PermissionUpdate, ctx: FamilyContext = Depends(family_ctx)):
    me = _require_parent(ctx)
    if req.grantee_id == me.id:
        raise HTTPException(status_code=422, detail="You always have access to your own data")
    member = (
        ctx.db.query(models.FamilyMember)
        .filter(models.FamilyMember.family_id == ctx.family_id, models.FamilyMember.user_id == req.grantee_id)
        .first()
    )
    if not member:
        raise HTTPException(status_code=404, detail="That person is not in your family")

    row = (
        ctx.db.query(models.PermissionMatrix)
        .filter(
            models.PermissionMatrix.grantor_id == me.id,
            models.PermissionMatrix.grantee_id == req.grantee_id,
            models.PermissionMatrix.module == req.module.value,
        )
        .first()
    )
    if row is None:
        row = models.PermissionMatrix(grantor_id=me.id, grantee_id=req.grantee_id, module=req.module.value)
        ctx.db.add(row)
    row.can_view = req.can_view
    row.can_edit = req.can_edit and req.can_view
    row.is_paused = req.is_paused
    ctx.db.add(
        models.AuditLog(
            family_id=ctx.family_id,
            actor_id=me.id,
            target_user_id=req.grantee_id,
            action="PERMISSION_UPDATED",
            detail=f"{req.module.value}: view={row.can_view} edit={row.can_edit} paused={row.is_paused}",
        )
    )
    ctx.db.commit()
    ctx.db.refresh(row)
    events.publish(ctx.family_id, events.PERMISSIONS_CHANGED, {"grantee_id": req.grantee_id, "module": req.module.value})
    return row


@router.post("/family/{family_id}/privacy/pause-all", response_model=schemas.PrivacyMatrixResponse)
def pause_all(req: schemas.PauseAllRequest, ctx: FamilyContext = Depends(family_ctx)):
    """Pause (or resume) every module for one family member, or for everyone."""
    me = _require_parent(ctx)
    targets = [u for u in _others(ctx, me) if not req.grantee_id or u.id == req.grantee_id]
    if req.grantee_id and not targets:
        raise HTTPException(status_code=404, detail="That person is not in your family")

    for grantee in targets:
        for module in MODULES:
            row = (
                ctx.db.query(models.PermissionMatrix)
                .filter(
                    models.PermissionMatrix.grantor_id == me.id,
                    models.PermissionMatrix.grantee_id == grantee.id,
                    models.PermissionMatrix.module == module,
                )
                .first()
            )
            if row is None:
                row = models.PermissionMatrix(grantor_id=me.id, grantee_id=grantee.id, module=module)
                ctx.db.add(row)
            row.is_paused = req.paused
    ctx.db.add(
        models.AuditLog(
            family_id=ctx.family_id,
            actor_id=me.id,
            action="PRIVACY_PAUSE_ALL" if req.paused else "PRIVACY_RESUME_ALL",
            detail=req.grantee_id or "everyone",
        )
    )
    ctx.db.commit()
    events.publish(ctx.family_id, events.PERMISSIONS_CHANGED, {"grantee_id": req.grantee_id, "module": "ALL"})
    return schemas.PrivacyMatrixResponse(
        grantor_id=me.id, grantor_name=me.name, modules=MODULES, grantees=_matrix_for(ctx, me, _others(ctx, me))
    )


_ACCESS_COPY = {
    "ACCESS_DENIED": "was blocked from viewing",
    "PERMISSION_UPDATED": "changed sharing",
    "PRIVACY_PAUSE_ALL": "paused all sharing",
    "PRIVACY_RESUME_ALL": "resumed sharing",
    "DOCUMENT_VIEWED": "opened a document",
    "DOCUMENT_DELETED": "deleted a document",
    "MEDICATION_UPDATED": "changed a medication",
    "PROVIDER_VERIFIED": "verified a provider",
    "PROVIDER_UNVERIFIED": "removed provider verification",
    "VOICE_CONSENT_GIVEN": "consented to share their voice",
    "VOICE_CONSENT_REVOKED": "withdrew voice consent and erased recordings",
    "VOICE_PROFILE_DELETED": "deleted a family voice",
    "VOICE_CLIP_UPLOADED": "recorded a voice phrase",
    "VOICE_CLIP_DELETED": "deleted a voice recording",
    "VOICE_SYNTHESIS_ENABLED": "allowed custom voice synthesis",
    "VOICE_SYNTHESIS_DISABLED": "turned off custom voice synthesis",
    "LOCATION_SHARING_ON": "turned on location sharing",
    "LOCATION_SHARING_OFF": "turned off location sharing",
}


@router.get("/family/{family_id}/privacy/access-log")
def access_log(limit: int = Query(50, ge=1, le=200), ctx: FamilyContext = Depends(family_ctx)):
    """Parents can review who accessed or changed their shared information."""
    me = _require_parent(ctx)
    rows = (
        ctx.db.query(models.AuditLog)
        .filter(models.AuditLog.family_id == ctx.family_id)
        .order_by(models.AuditLog.timestamp.desc())
        .limit(limit)
        .all()
    )
    ids = {r.actor_id for r in rows if r.actor_id} | {r.target_user_id for r in rows if r.target_user_id}
    names = {u.id: u.name for u in ctx.db.query(models.User).filter(models.User.id.in_(ids or [""])).all()}
    return [
        {
            "id": r.id,
            "action": r.action,
            "summary": f"{names.get(r.actor_id, 'Someone') if r.actor_id != me.id else 'You'} {_ACCESS_COPY.get(r.action, r.action.replace('_', ' ').lower())}",
            "detail": r.detail,
            "actor_name": names.get(r.actor_id),
            "target_name": names.get(r.target_user_id),
            "timestamp": r.timestamp.isoformat() + "Z" if r.timestamp else None,
        }
        for r in rows
    ]
