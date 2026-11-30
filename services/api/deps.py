"""Family-scoped request context and the parent-controlled consent check."""
import logging
from dataclasses import dataclass
from typing import Callable, Optional

from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

import auth
import models
from config import settings
from database import get_db

logger = logging.getLogger("dor.deps")


@dataclass
class FamilyContext:
    family_id: str
    user: Optional[models.User]
    db: Session

    @property
    def user_id(self) -> Optional[str]:
        return self.user.id if self.user else None


def resolve_family_id(family_id: str, user: Optional[models.User], db: Session) -> str:
    """Map the 'default' alias to the caller's own family, or the first family in demo mode."""
    if family_id and family_id != "default":
        if not db.query(models.Family.id).filter(models.Family.id == family_id).first():
            raise HTTPException(status_code=404, detail="Family not found")
        return family_id

    if user:
        membership = (
            db.query(models.FamilyMember)
            .filter(models.FamilyMember.user_id == user.id)
            .order_by(models.FamilyMember.joined_at.asc())
            .first()
        )
        if membership:
            return membership.family_id
        raise HTTPException(status_code=404, detail="You have not joined a family yet")

    if settings.require_auth:
        raise HTTPException(status_code=401, detail="Authorization header missing")
    family = db.query(models.Family).order_by(models.Family.created_at.asc()).first()
    if not family:
        raise HTTPException(status_code=404, detail="No family found. Run the seed script or create a family.")
    return family.id


def family_ctx(
    family_id: str,
    user: Optional[models.User] = Depends(auth.get_optional_current_user),
    db: Session = Depends(get_db),
) -> FamilyContext:
    """Resolve the family and enforce membership whenever a caller identity is known."""
    if settings.require_auth and not user:
        raise HTTPException(status_code=401, detail="Authorization header missing")
    fid = resolve_family_id(family_id, user, db)
    if user:
        auth.verify_family_access(user, fid, db)
    return FamilyContext(family_id=fid, user=user, db=db)


def _client_ip(request: Optional[Request]) -> Optional[str]:
    return request.client.host if request is not None and request.client else None


def check_module_permission(
    db: Session,
    family_id: str,
    user: Optional[models.User],
    module: models.PermissionModule,
    write: bool = False,
    request: Optional[Request] = None,
) -> None:
    """Raise 403 when a parent has withheld or paused `module` for this user.

    A parent's own data is always visible to them. With no stored row the family default (shared)
    applies; any row a parent has written for this grantee is enforced.
    """
    if user is None:
        return

    parents = (
        db.query(models.User)
        .join(models.FamilyMember, models.FamilyMember.user_id == models.User.id)
        .filter(
            models.FamilyMember.family_id == family_id,
            models.User.role == models.UserRole.PARENT.value,
            models.User.id != user.id,
        )
        .all()
    )
    if not parents:
        return

    rows = (
        db.query(models.PermissionMatrix)
        .filter(
            models.PermissionMatrix.grantee_id == user.id,
            models.PermissionMatrix.module == module.value,
            models.PermissionMatrix.grantor_id.in_([p.id for p in parents]),
        )
        .all()
    )
    names = {p.id: p.name for p in parents}
    for row in rows:
        blocked = (not row.can_view) or row.is_paused or (write and not row.can_edit)
        if blocked:
            reason = "paused" if row.is_paused else "restricted"
            db.add(
                models.AuditLog(
                    family_id=family_id,
                    actor_id=user.id,
                    target_user_id=row.grantor_id,
                    action="ACCESS_DENIED",
                    detail=f"{module.value}:{'write' if write else 'read'}:{reason}",
                    ip_address=_client_ip(request),
                )
            )
            db.commit()
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "PRIVACY_RESTRICTED",
                    "module": module.value,
                    "message": f"{names.get(row.grantor_id, 'A parent')} has {reason} sharing "
                    f"{module.value.lower()} with you.",
                },
            )


def has_module_access(
    db: Session, family_id: str, user: Optional[models.User], module: models.PermissionModule
) -> bool:
    try:
        check_module_permission(db, family_id, user, module)
        return True
    except HTTPException:
        return False


def verify_module_permission(module: models.PermissionModule, write: bool = False) -> Callable:
    """FastAPI dependency factory protecting sensitive modules behind the privacy matrix.

    Usage: `ctx: FamilyContext = Depends(verify_module_permission(PermissionModule.HEALTH))`
    """

    def dependency(request: Request, ctx: FamilyContext = Depends(family_ctx)) -> FamilyContext:
        check_module_permission(ctx.db, ctx.family_id, ctx.user, module, write=write, request=request)
        return ctx

    return dependency
