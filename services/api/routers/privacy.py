from typing import Dict, List

from fastapi import APIRouter, Depends, HTTPException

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
