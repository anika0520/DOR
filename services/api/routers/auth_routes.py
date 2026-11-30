import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

import auth
import models
import schemas
from config import settings
from database import get_db
from notifications.sms import get_sms_provider
from ratelimit import limiter

logger = logging.getLogger("dor.auth")
router = APIRouter(tags=["auth"])


def _mask(phone: str) -> str:
    return phone[:3] + "*" * max(0, len(phone) - 6) + phone[-3:]


@router.post("/auth/login", response_model=schemas.LoginResponse)
@limiter.limit(settings.otp_rate_limit)
def login(request: Request, req: schemas.LoginRequest, db: Session = Depends(get_db)):
    """Send a 6-digit OTP (valid for OTP_TTL_SECONDS) through the configured SMS gateway."""
    code = auth.issue_otp(db, req.phone)
    delivered = get_sms_provider().send_otp(req.phone, code)
    if not delivered and not settings.demo_mode:
        raise HTTPException(status_code=503, detail="Could not send the OTP right now. Please try again shortly.")

    return schemas.LoginResponse(
        message=f"OTP sent to {_mask(req.phone)}",
        expires_in=settings.otp_ttl_seconds,
        is_demo=bool(settings.demo_mode),
        otp=settings.demo_otp if settings.demo_mode else None,
    )


@router.post("/auth/verify", response_model=schemas.TokenResponse)
@limiter.limit(settings.otp_rate_limit)
def verify(request: Request, req: schemas.VerifyRequest, db: Session = Depends(get_db)):
    if not auth.verify_otp(db, req.phone, req.otp):
        hint = f" Use {settings.demo_otp} for demo." if settings.demo_mode else ""
        raise HTTPException(status_code=400, detail=f"Invalid or expired OTP code.{hint}")

    user = db.query(models.User).filter(models.User.phone == req.phone).first()
    if not user:
        if settings.demo_mode and not req.name and not req.role:
            is_parent = "9999999999" in req.phone
            role = models.UserRole.PARENT.value if is_parent else models.UserRole.CHILD.value
            name = "Meena Sharma" if is_parent else "Anika Sharma"
        else:
            role = (req.role or models.UserRole.CHILD).value
            name = req.name or "DOR Member"
        user = models.User(phone=req.phone, role=role, name=name)
        db.add(user)
        db.commit()
        db.refresh(user)

    membership = (
        db.query(models.FamilyMember)
        .filter(models.FamilyMember.user_id == user.id)
        .order_by(models.FamilyMember.joined_at.asc())
        .first()
    )
    family_id = membership.family_id if membership else None

    # Demo convenience only: attach seeded demo accounts to the seeded family if needed
    DEMO_PHONES = {"+919999999999", "+918888888888", "+917777777777", "9999999999", "8888888888", "7777777777"}
    if not family_id and settings.demo_mode and user.phone in DEMO_PHONES:
        existing = db.query(models.Family).order_by(models.Family.created_at.asc()).first()
        if existing:
            db.add(models.FamilyMember(family_id=existing.id, user_id=user.id))
            db.commit()
            family_id = existing.id

    return schemas.TokenResponse(
        access_token=auth.create_token(user_id=user.id, role=user.role, family_id=family_id),
        user_id=user.id,
        role=user.role,
        name=user.name,
        family_id=family_id,
    )


@router.get("/auth/me", response_model=schemas.ProfileResponse)
def me(user: models.User = Depends(auth.get_current_user), db: Session = Depends(get_db)):
    membership = (
        db.query(models.FamilyMember)
        .filter(models.FamilyMember.user_id == user.id)
        .order_by(models.FamilyMember.joined_at.asc())
        .first()
    )
    family: Optional[models.Family] = (
        db.query(models.Family).filter(models.Family.id == membership.family_id).first() if membership else None
    )
    return schemas.ProfileResponse(
        id=user.id,
        name=user.name,
        phone=user.phone,
        role=user.role,
        language_preference=user.language_preference,
        family_id=family.id if family else None,
        family_name=family.name if family else None,
    )


@router.patch("/auth/me", response_model=schemas.UserResponse)
def update_me(
    req: schemas.ProfileUpdate,
    user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    if req.name is not None:
        user.name = req.name.strip()
    if req.language_preference is not None:
        user.language_preference = req.language_preference
    db.commit()
    db.refresh(user)
    return user


@router.post("/devices", status_code=204)
def register_device(
    req: schemas.DeviceRegisterRequest,
    user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    """Register (or move) a push token to the calling user."""
    device = db.query(models.UserDevice).filter(models.UserDevice.token == req.token).first()
    if device:
        device.user_id = user.id
        device.platform = req.platform.value
    else:
        db.add(models.UserDevice(user_id=user.id, token=req.token, platform=req.platform.value))
    db.commit()


@router.delete("/devices", status_code=204)
def unregister_device(
    token: str,
    user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db),
):
    db.query(models.UserDevice).filter(
        models.UserDevice.token == token, models.UserDevice.user_id == user.id
    ).delete(synchronize_session=False)
    db.commit()
