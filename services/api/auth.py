"""
DOR authentication.

- JWT access tokens (HS256) signed with a validated SECRET_KEY
- Hashed, expiring, attempt-limited OTP codes persisted in the database
- Strict / optional current-user dependencies
"""
import datetime
import hashlib
import hmac
import secrets
from typing import Optional

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

import models
from config import settings
from database import get_db

ALGORITHM = "HS256"
OTP_ISSUE_WINDOW_MINUTES = 10
OTP_ISSUE_MAX_PER_WINDOW = 10

security = HTTPBearer(auto_error=False)


# ─── JWT ─────────────────────────────────────────────────────────

def create_token(user_id: str, role: str, family_id: Optional[str] = None) -> str:
    now = datetime.datetime.utcnow()
    payload = {
        "sub": user_id,
        "role": role,
        "family_id": family_id,
        "exp": now + datetime.timedelta(hours=settings.token_expire_hours),
        "iat": now,
    }
    return jwt.encode(payload, settings.secret_key, algorithm=ALGORITHM)


def decode_token(token: str) -> dict:
    try:
        return jwt.decode(token, settings.secret_key, algorithms=[ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token has expired. Please login again.")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid authorization token.")


# ─── OTP ─────────────────────────────────────────────────────────

def _hash_otp(phone: str, code: str) -> str:
    return hmac.new(settings.secret_key.encode(), f"{phone}:{code}".encode(), hashlib.sha256).hexdigest()


def issue_otp(db: Session, phone: str) -> str:
    """Create a fresh 6-digit OTP for `phone`, invalidating earlier ones. Raises 429 on abuse."""
    now = datetime.datetime.utcnow()
    window_start = now - datetime.timedelta(minutes=OTP_ISSUE_WINDOW_MINUTES)
    recent = (
        db.query(models.OTPCode)
        .filter(models.OTPCode.phone == phone, models.OTPCode.created_at >= window_start)
        .count()
    )
    if recent >= OTP_ISSUE_MAX_PER_WINDOW:
        raise HTTPException(status_code=429, detail="Too many OTP requests for this number. Try again later.")

    db.query(models.OTPCode).filter(
        models.OTPCode.phone == phone, models.OTPCode.consumed == False  # noqa: E712
    ).update({"consumed": True})

    code = f"{secrets.randbelow(1_000_000):06d}"
    db.add(
        models.OTPCode(
            phone=phone,
            code_hash=_hash_otp(phone, code),
            expires_at=now + datetime.timedelta(seconds=settings.otp_ttl_seconds),
        )
    )
    # Opportunistic cleanup of expired rows
    db.query(models.OTPCode).filter(
        models.OTPCode.expires_at < now - datetime.timedelta(days=1)
    ).delete(synchronize_session=False)
    db.commit()
    return code


def verify_otp(db: Session, phone: str, code: str) -> bool:
    if settings.demo_mode and hmac.compare_digest(code, settings.demo_otp):
        return True

    now = datetime.datetime.utcnow()
    row = (
        db.query(models.OTPCode)
        .filter(
            models.OTPCode.phone == phone,
            models.OTPCode.consumed == False,  # noqa: E712
            models.OTPCode.expires_at > now,
        )
        .order_by(models.OTPCode.created_at.desc())
        .first()
    )
    if not row:
        return False
    if row.attempts >= settings.otp_max_attempts:
        row.consumed = True
        db.commit()
        return False

    row.attempts += 1
    if hmac.compare_digest(row.code_hash, _hash_otp(phone, code)):
        row.consumed = True
        db.commit()
        return True
    db.commit()
    return False


# ─── Current user ────────────────────────────────────────────────

def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
) -> models.User:
    """Strict dependency: requires a valid JWT."""
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=401, detail="Authorization header missing")
    payload = decode_token(credentials.credentials)
    user = db.query(models.User).filter(models.User.id == payload["sub"]).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="User not found")
    return user


def get_optional_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
) -> Optional[models.User]:
    """Returns the user when a Bearer token is present (and valid); None for anonymous calls."""
    if not credentials or not credentials.credentials:
        return None
    return get_current_user(credentials, db)


def user_from_token(token: Optional[str], db: Session) -> Optional[models.User]:
    """Resolve a user from a raw token string (used by WebSocket handshakes)."""
    if not token:
        return None
    payload = decode_token(token)
    user = db.query(models.User).filter(models.User.id == payload["sub"]).first()
    return user if user and user.is_active else None


def is_family_member(user: models.User, family_id: str, db: Session) -> bool:
    return (
        db.query(models.FamilyMember)
        .filter(models.FamilyMember.user_id == user.id, models.FamilyMember.family_id == family_id)
        .first()
        is not None
    )


def verify_family_access(user: models.User, family_id: str, db: Session) -> bool:
    if not is_family_member(user, family_id, db):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to access this family's data",
        )
    return True
