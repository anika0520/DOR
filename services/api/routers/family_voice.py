"""Family Voice Alarm: consented family voice profiles, encrypted recordings, alarm settings and plans.

Access rules
- Only the voice owner can record/upload audio for their profile or turn on custom voice synthesis.
- Recordings can be heard only by the voice owner and the family's parents.
- Only parents manage alarm settings (their own) and the plan for their device.
- The owner can withdraw consent at any time: every recording, generated clip and provider voice is erased.
"""
import datetime
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from sqlalchemy.orm import Session

import activity
import events
import models
import schemas
import voice_alarm
import voice_synthesis
import voice_vault
from config import settings
from deps import FamilyContext, family_ctx, has_module_access
from notifications.service import family_user_ids, notify_users
from timeline import add_timeline_event
from timeutil import format_local, utcnow

router = APIRouter(tags=["family-voice"])


# ─── Helpers ─────────────────────────────────────────────────────

def _iso(value: Optional[datetime.datetime]) -> Optional[str]:
    if value is None:
        return None
    return value.replace(microsecond=0).isoformat() + "Z"


def _user(ctx: FamilyContext) -> models.User:
    if not ctx.user:
        raise HTTPException(status_code=401, detail="Sign in to use Family Voice")
    return ctx.user


def _is_parent(user: models.User) -> bool:
    return user.role == models.UserRole.PARENT.value


def _require_parent(ctx: FamilyContext) -> models.User:
    user = _user(ctx)
    if not _is_parent(user):
        raise HTTPException(status_code=403, detail="Only parents can change their voice alarm settings")
    return user


def _profile(ctx: FamilyContext, profile_id: str) -> models.VoiceProfile:
    row = (
        ctx.db.query(models.VoiceProfile)
        .filter(models.VoiceProfile.id == profile_id, models.VoiceProfile.family_id == ctx.family_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Voice profile not found")
    return row


def _require_owner(ctx: FamilyContext, profile: models.VoiceProfile) -> models.User:
    user = _user(ctx)
    if profile.owner_user_id != user.id:
        raise HTTPException(
            status_code=403,
            detail="Only the person whose voice this is can record, upload or synthesise it",
        )
    return user


def _can_listen(user: Optional[models.User], profile: models.VoiceProfile) -> bool:
    return bool(user and (user.id == profile.owner_user_id or _is_parent(user)))


def _audit(ctx: FamilyContext, action: str, detail: str, target: Optional[str] = None, request: Optional[Request] = None) -> None:
    ctx.db.add(
        models.AuditLog(
            family_id=ctx.family_id,
            actor_id=ctx.user_id,
            target_user_id=target,
            action=action,
            detail=detail[:250],
            ip_address=request.client.host if request is not None and request.client else None,
        )
    )


def _clip_response(ctx: FamilyContext, clip: models.VoiceClip, listen: bool) -> schemas.VoiceClipResponse:
    return schemas.VoiceClipResponse(
        id=clip.id,
        kind=clip.kind,
        phrase_key=clip.phrase_key,
        transcript=clip.transcript,
        mime_type=clip.mime_type,
        size_bytes=clip.size_bytes,
        sha256=clip.sha256,
        audio_url=f"/family/{ctx.family_id}/voice/clips/{clip.id}/audio" if listen else None,
        created_at=clip.created_at,
    )


def _profile_response(ctx: FamilyContext, profile: models.VoiceProfile, names: Dict[str, str]) -> schemas.VoiceProfileResponse:
    listen = _can_listen(ctx.user, profile)
    visible = [c for c in profile.clips if c.kind != models.VoiceClipKind.GENERATED.value]
    visible.sort(key=lambda c: (c.kind, c.phrase_key or "", c.created_at or datetime.datetime.min))
    return schemas.VoiceProfileResponse(
        id=profile.id,
        owner_user_id=profile.owner_user_id,
        owner_name=names.get(profile.owner_user_id, "Family member"),
        display_name=profile.display_name,
        relationship_label=profile.relationship_label,
        address_term=profile.address_term,
        status=profile.status,
        is_active=profile.is_active,
        is_mine=bool(ctx.user and ctx.user.id == profile.owner_user_id),
        can_listen=listen,
        consent_given_at=profile.consent_given_at,
        consent_version=profile.consent_version,
        consent_revoked_at=profile.consent_revoked_at,
        synthesis_enabled=bool(profile.synthesis_voice_id and profile.synthesis_consent_at),
        phrase_categories=sorted({c.phrase_key for c in profile.clips if c.kind == "PHRASE" and c.phrase_key}),
        clips=[_clip_response(ctx, c, listen) for c in visible],
        created_at=profile.created_at,
    )


def _names(db: Session, family_id: str) -> Dict[str, str]:
    rows = (
        db.query(models.User.id, models.User.name)
        .join(models.FamilyMember, models.FamilyMember.user_id == models.User.id)
        .filter(models.FamilyMember.family_id == family_id)
        .all()
    )
    return {uid: name for uid, name in rows}


def _detach_from_settings(db: Session, family_id: str, profile_id: str) -> None:
    for row in db.query(models.VoiceAlarmSettings).filter(models.VoiceAlarmSettings.family_id == family_id).all():
        changed = False
        if row.default_profile_id == profile_id:
            row.default_profile_id = None
            changed = True
        mapping = dict(row.category_profiles or {})
        for key, value in list(mapping.items()):
            if value == profile_id:
                mapping[key] = None
                changed = True
        if changed:
            row.category_profiles = mapping


def _erase_audio(db: Session, profile: models.VoiceProfile, kinds: Optional[List[str]] = None) -> int:
    count = 0
    for clip in list(profile.clips):
        if kinds and clip.kind not in kinds:
            continue
        voice_vault.erase(clip.storage_path)
        db.delete(clip)
        count += 1
    return count


def _changed(ctx: FamilyContext, profile_id: Optional[str] = None) -> None:
    events.publish(ctx.family_id, events.VOICE_CHANGED, {"profile_id": profile_id})


# ─── Capabilities ────────────────────────────────────────────────

@router.get("/family/{family_id}/voice/capabilities")
def voice_capabilities(ctx: FamilyContext = Depends(family_ctx)):
    return {
        "synthesis_available": voice_synthesis.available(),
        "synthesis_unavailable_reason": voice_synthesis.unavailable_reason(),
        "consent_version": voice_alarm.CONSENT_VERSION,
        "consent_statement": voice_alarm.CONSENT_STATEMENT,
        "synthesis_consent_statement": voice_alarm.SYNTHESIS_CONSENT_STATEMENT,
        "categories": [{"key": k, "label": voice_alarm.CATEGORY_LABEL[k], "script": voice_alarm.PHRASE_SCRIPTS[k]} for k in voice_alarm.CATEGORIES],
        "max_clip_mb": settings.max_voice_clip_mb,
        "max_clips_per_profile": settings.max_voice_clips_per_profile,
        "alarm_tones": ["CHIME", "BELL", "SOFT"],
    }


# ─── Profiles ────────────────────────────────────────────────────

@router.get("/family/{family_id}/voice/profiles", response_model=List[schemas.VoiceProfileResponse])
def list_profiles(include_revoked: bool = False, ctx: FamilyContext = Depends(family_ctx)):
    query = ctx.db.query(models.VoiceProfile).filter(models.VoiceProfile.family_id == ctx.family_id)
    if not include_revoked:
        query = query.filter(models.VoiceProfile.status == models.VoiceProfileStatus.ACTIVE.value)
    names = _names(ctx.db, ctx.family_id)
    return [_profile_response(ctx, p, names) for p in query.order_by(models.VoiceProfile.created_at.asc()).all()]


@router.post("/family/{family_id}/voice/profiles", response_model=schemas.VoiceProfileResponse, status_code=201)
def create_profile(req: schemas.VoiceProfileCreate, request: Request, ctx: FamilyContext = Depends(family_ctx)):
    """Create your *own* voice profile. Explicit consent to the current statement is required."""
    user = _user(ctx)
    if not req.consent.agreed:
        raise HTTPException(status_code=422, detail="Your explicit consent is needed before DOR can store your voice")
    if req.consent.statement_version != voice_alarm.CONSENT_VERSION:
        raise HTTPException(status_code=409, detail="The consent wording has changed. Please read and agree to the latest version.")
    existing = (
        ctx.db.query(models.VoiceProfile)
        .filter(
            models.VoiceProfile.family_id == ctx.family_id,
            models.VoiceProfile.owner_user_id == user.id,
            models.VoiceProfile.status == models.VoiceProfileStatus.ACTIVE.value,
        )
        .first()
    )
    if existing:
        raise HTTPException(status_code=409, detail="You already have a voice profile in this family")
    now = utcnow()
    profile = models.VoiceProfile(
        family_id=ctx.family_id,
        owner_user_id=user.id,
        display_name=req.display_name.strip(),
        relationship_label=(req.relationship_label or "").strip() or None,
        address_term=(req.address_term or "").strip() or None,
        consent_statement=voice_alarm.CONSENT_STATEMENT,
        consent_version=voice_alarm.CONSENT_VERSION,
        consent_given_at=now,
        consent_ip=request.client.host if request.client else None,
    )
    ctx.db.add(profile)
    ctx.db.flush()
    _audit(ctx, "VOICE_CONSENT_GIVEN", f"{profile.display_name} ({voice_alarm.CONSENT_VERSION})", request=request)
    ctx.db.commit()
    ctx.db.refresh(profile)
    first = user.name.split()[0]
    notify_users(
        ctx.db,
        ctx.family_id,
        family_user_ids(ctx.db, ctx.family_id, role=models.UserRole.PARENT.value, exclude=[user.id]),
        kind="VOICE",
        title=f"{first} added their voice for your reminders",
        body="You can preview it and choose where it plays in Family Voice settings.",
        push=False,
    )
    _changed(ctx, profile.id)
    return _profile_response(ctx, profile, _names(ctx.db, ctx.family_id))


@router.patch("/family/{family_id}/voice/profiles/{profile_id}", response_model=schemas.VoiceProfileResponse)
def update_profile(profile_id: str, req: schemas.VoiceProfileUpdate, ctx: FamilyContext = Depends(family_ctx)):
    user = _user(ctx)
    profile = _profile(ctx, profile_id)
    if profile.status != models.VoiceProfileStatus.ACTIVE.value:
        raise HTTPException(status_code=409, detail="Consent for this voice was withdrawn")
    is_owner = user.id == profile.owner_user_id
    if not (is_owner or _is_parent(user)):
        raise HTTPException(status_code=403, detail="Only the voice owner or a parent can change this voice profile")
    if req.is_active is not None:
        if not _is_parent(user):
            raise HTTPException(status_code=403, detail="Only parents can switch a voice on or off for their reminders")
        profile.is_active = req.is_active
        if not req.is_active:
            _detach_from_settings(ctx.db, ctx.family_id, profile.id)
    if req.display_name is not None:
        profile.display_name = req.display_name.strip()
    if req.relationship_label is not None:
        profile.relationship_label = req.relationship_label.strip() or None
    if req.address_term is not None:
        profile.address_term = req.address_term.strip() or None
    ctx.db.commit()
    ctx.db.refresh(profile)
    _changed(ctx, profile.id)
    return _profile_response(ctx, profile, _names(ctx.db, ctx.family_id))


@router.post("/family/{family_id}/voice/profiles/{profile_id}/revoke-consent", response_model=schemas.VoiceProfileResponse)
def revoke_consent(profile_id: str, request: Request, ctx: FamilyContext = Depends(family_ctx)):
    """Withdraw consent: erase every recording, generated clip and provider voice for this profile."""
    profile = _profile(ctx, profile_id)
    user = _require_owner(ctx, profile)
    if profile.status == models.VoiceProfileStatus.REVOKED.value:
        return _profile_response(ctx, profile, _names(ctx.db, ctx.family_id))
    provider_deleted = voice_synthesis.delete_voice(profile.synthesis_voice_id)
    erased = _erase_audio(ctx.db, profile)
    voice_vault.erase_profile_folder(ctx.family_id, profile.id)
    profile.status = models.VoiceProfileStatus.REVOKED.value
    profile.is_active = False
    profile.consent_revoked_at = utcnow()
    profile.synthesis_voice_id = None
    profile.synthesis_consent_at = None
    _detach_from_settings(ctx.db, ctx.family_id, profile.id)
    _audit(
        ctx,
        "VOICE_CONSENT_REVOKED",
        f"{profile.display_name}: {erased} recording(s) erased" + ("" if provider_deleted else "; provider voice deletion pending"),
        request=request,
    )
    ctx.db.commit()
    ctx.db.refresh(profile)
    notify_users(
        ctx.db,
        ctx.family_id,
        family_user_ids(ctx.db, ctx.family_id, role=models.UserRole.PARENT.value, exclude=[user.id]),
        kind="VOICE",
        title=f"{user.name.split()[0]}'s voice is no longer used for reminders",
        body="Your reminders will use the standard alarm and phone voice instead.",
        push=False,
    )
    _changed(ctx, profile.id)
    return _profile_response(ctx, profile, _names(ctx.db, ctx.family_id))


@router.delete("/family/{family_id}/voice/profiles/{profile_id}", status_code=204)
def delete_profile(profile_id: str, request: Request, ctx: FamilyContext = Depends(family_ctx)):
    """Permanently remove a voice profile and all its audio (voice owner or a parent)."""
    user = _user(ctx)
    profile = _profile(ctx, profile_id)
    if not (user.id == profile.owner_user_id or _is_parent(user)):
        raise HTTPException(status_code=403, detail="Only the voice owner or a parent can remove this voice")
    voice_synthesis.delete_voice(profile.synthesis_voice_id)
    erased = _erase_audio(ctx.db, profile)
    voice_vault.erase_profile_folder(ctx.family_id, profile.id)
    _detach_from_settings(ctx.db, ctx.family_id, profile.id)
    _audit(ctx, "VOICE_PROFILE_DELETED", f"{profile.display_name}: {erased} recording(s) erased", target=profile.owner_user_id, request=request)
    ctx.db.delete(profile)
    ctx.db.commit()
    _changed(ctx, profile_id)
    return Response(status_code=204)


# ─── Recordings ──────────────────────────────────────────────────

@router.post("/family/{family_id}/voice/profiles/{profile_id}/clips", response_model=schemas.VoiceClipResponse, status_code=201)
def upload_clip(
    profile_id: str,
    request: Request,
    audio: UploadFile = File(...),
    kind: str = Form(default="PHRASE"),
    phrase_key: Optional[str] = Form(default=None),
    transcript: Optional[str] = Form(default=None),
    ctx: FamilyContext = Depends(family_ctx),
):
    profile = _profile(ctx, profile_id)
    _require_owner(ctx, profile)
    if profile.status != models.VoiceProfileStatus.ACTIVE.value:
        raise HTTPException(status_code=409, detail="Consent for this voice was withdrawn. Create a new profile to record again.")
    kind = (kind or "").upper()
    if kind not in (models.VoiceClipKind.PHRASE.value, models.VoiceClipKind.SAMPLE.value):
        raise HTTPException(status_code=422, detail="kind must be PHRASE or SAMPLE")
    if kind == "PHRASE":
        phrase_key = (phrase_key or "").upper()
        if phrase_key not in voice_alarm.CATEGORIES:
            raise HTTPException(status_code=422, detail="phrase_key must be one of: " + ", ".join(voice_alarm.CATEGORIES))
    else:
        phrase_key = None
    limit = settings.max_voice_clip_mb * 1024 * 1024
    data = audio.file.read(limit + 1)
    if not data:
        raise HTTPException(status_code=400, detail="Empty recording")
    if len(data) > limit:
        raise HTTPException(status_code=413, detail=f"Recordings can be up to {settings.max_voice_clip_mb} MB")
    mime = voice_vault.audio_kind(data)
    if not mime:
        raise HTTPException(status_code=415, detail="Unsupported audio format")
    owned = [c for c in profile.clips if c.kind != models.VoiceClipKind.GENERATED.value]
    replacing = [c for c in owned if kind == "PHRASE" and c.kind == "PHRASE" and c.phrase_key == phrase_key]
    if len(owned) - len(replacing) >= settings.max_voice_clips_per_profile:
        raise HTTPException(status_code=409, detail="This voice profile has the maximum number of recordings. Delete one first.")

    path, digest = voice_vault.store(ctx.family_id, profile.id, data)
    for old in replacing:  # a newer take of the same phrase replaces the old one
        voice_vault.erase(old.storage_path)
        ctx.db.delete(old)
    clip = models.VoiceClip(
        profile_id=profile.id,
        family_id=ctx.family_id,
        kind=kind,
        phrase_key=phrase_key,
        transcript=(transcript or "").strip()[:300] or None,
        storage_path=path,
        mime_type=mime,
        size_bytes=len(data),
        sha256=digest,
    )
    ctx.db.add(clip)
    _audit(ctx, "VOICE_CLIP_UPLOADED", f"{profile.display_name}: {kind.lower()} {phrase_key or ''}".strip(), request=request)
    ctx.db.commit()
    ctx.db.refresh(clip)
    _changed(ctx, profile.id)
    return _clip_response(ctx, clip, True)


@router.delete("/family/{family_id}/voice/profiles/{profile_id}/clips/{clip_id}", status_code=204)
def delete_clip(profile_id: str, clip_id: str, ctx: FamilyContext = Depends(family_ctx)):
    user = _user(ctx)
    profile = _profile(ctx, profile_id)
    if not (user.id == profile.owner_user_id or _is_parent(user)):
        raise HTTPException(status_code=403, detail="Only the voice owner or a parent can delete this recording")
    clip = next((c for c in profile.clips if c.id == clip_id), None)
    if not clip:
        raise HTTPException(status_code=404, detail="Recording not found")
    voice_vault.erase(clip.storage_path)
    ctx.db.delete(clip)
    _audit(ctx, "VOICE_CLIP_DELETED", f"{profile.display_name}: {clip.kind.lower()} {clip.phrase_key or ''}".strip())
    ctx.db.commit()
    _changed(ctx, profile.id)
    return Response(status_code=204)


@router.get("/family/{family_id}/voice/clips/{clip_id}/audio")
def clip_audio(clip_id: str, ctx: FamilyContext = Depends(family_ctx)):
    clip = (
        ctx.db.query(models.VoiceClip)
        .filter(models.VoiceClip.id == clip_id, models.VoiceClip.family_id == ctx.family_id)
        .first()
    )
    if not clip:
        raise HTTPException(status_code=404, detail="Recording not found")
    profile = clip.profile
    if profile.status != models.VoiceProfileStatus.ACTIVE.value:
        raise HTTPException(status_code=410, detail="Consent for this voice was withdrawn")
    if not _can_listen(ctx.user, profile):
        raise HTTPException(status_code=403, detail="Only the voice owner and parents can listen to family voice recordings")
    try:
        data = voice_vault.load(clip.storage_path)
    except voice_vault.VoiceVaultError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return Response(
        content=data,
        media_type=clip.mime_type,
        headers={"Cache-Control": "private, no-store", "X-Voice-Profile": profile.id, "X-Content-SHA256": clip.sha256},
    )


# ─── Consented custom voice synthesis ────────────────────────────

@router.post("/family/{family_id}/voice/profiles/{profile_id}/synthesis", response_model=schemas.VoiceProfileResponse)
def enable_synthesis(profile_id: str, req: schemas.VoiceSynthesisRequest, request: Request, ctx: FamilyContext = Depends(family_ctx)):
    profile = _profile(ctx, profile_id)
    _require_owner(ctx, profile)
    if not req.consent:
        raise HTTPException(status_code=422, detail="Separate consent is needed before your voice can be recreated")
    if profile.status != models.VoiceProfileStatus.ACTIVE.value:
        raise HTTPException(status_code=409, detail="Consent for this voice was withdrawn")
    if not voice_synthesis.available():
        raise HTTPException(
            status_code=503,
            detail={"code": "VOICE_SYNTHESIS_UNAVAILABLE", "message": f"{voice_synthesis.unavailable_reason()}. Recorded phrases still work."},
        )
    samples = []
    for clip in profile.clips:
        if clip.kind in ("PHRASE", "SAMPLE"):
            try:
                samples.append((f"{clip.id}.audio", voice_vault.load(clip.storage_path), clip.mime_type))
            except voice_vault.VoiceVaultError:
                continue
    if not samples:
        raise HTTPException(status_code=409, detail="Record at least one phrase or sample first")
    try:
        voice_id = voice_synthesis.create_voice(
            f"DOR {profile.display_name} {profile.id[:8]}", samples, f"Created with the owner's consent ({voice_alarm.CONSENT_VERSION}) for DOR family reminders only."
        )
    except voice_synthesis.SynthesisUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except voice_synthesis.SynthesisError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    profile.synthesis_voice_id = voice_id
    profile.synthesis_provider = voice_synthesis.PROVIDER
    profile.synthesis_consent_at = utcnow()
    _audit(ctx, "VOICE_SYNTHESIS_ENABLED", profile.display_name, request=request)
    ctx.db.commit()
    ctx.db.refresh(profile)
    _changed(ctx, profile.id)
    return _profile_response(ctx, profile, _names(ctx.db, ctx.family_id))


@router.delete("/family/{family_id}/voice/profiles/{profile_id}/synthesis", response_model=schemas.VoiceProfileResponse)
def disable_synthesis(profile_id: str, ctx: FamilyContext = Depends(family_ctx)):
    profile = _profile(ctx, profile_id)
    _require_owner(ctx, profile)
    voice_synthesis.delete_voice(profile.synthesis_voice_id)
    erased = _erase_audio(ctx.db, profile, kinds=[models.VoiceClipKind.GENERATED.value])
    profile.synthesis_voice_id = None
    profile.synthesis_consent_at = None
    profile.synthesis_provider = None
    _audit(ctx, "VOICE_SYNTHESIS_DISABLED", f"{profile.display_name}: {erased} generated clip(s) erased")
    ctx.db.commit()
    ctx.db.refresh(profile)
    _changed(ctx, profile.id)
    return _profile_response(ctx, profile, _names(ctx.db, ctx.family_id))


# ─── Parent alarm settings & plan ────────────────────────────────

@router.get("/family/{family_id}/voice/alarm-settings", response_model=schemas.VoiceAlarmSettingsResponse)
def get_alarm_settings(ctx: FamilyContext = Depends(family_ctx)):
    parent = _require_parent(ctx)
    return voice_alarm.settings_dict(voice_alarm.get_settings(ctx.db, ctx.family_id, parent.id))


@router.put("/family/{family_id}/voice/alarm-settings", response_model=schemas.VoiceAlarmSettingsResponse)
def put_alarm_settings(req: schemas.VoiceAlarmSettingsBody, ctx: FamilyContext = Depends(family_ctx)):
    parent = _require_parent(ctx)
    row = voice_alarm.get_settings(ctx.db, ctx.family_id, parent.id)
    usable = voice_alarm.usable_profiles(ctx.db, ctx.family_id)
    referenced = [pid for pid in [req.default_profile_id, *req.category_profiles.values()] if pid]
    for pid in referenced:
        if pid not in usable:
            raise HTTPException(status_code=422, detail="That voice isn't available. It may be switched off or its consent was withdrawn.")
    row.enabled = req.enabled
    row.default_profile_id = req.default_profile_id
    # PUT replaces the whole settings object; categories left out fall back to their defaults.
    row.category_profiles = {c: req.category_profiles.get(c) for c in voice_alarm.CATEGORIES}
    row.category_enabled = {c: bool(req.category_enabled.get(c, voice_alarm.DEFAULT_ENABLED[c])) for c in voice_alarm.CATEGORIES}
    for field in (
        "alarm_tone",
        "vibrate",
        "snooze_minutes",
        "repeat_count",
        "repeat_interval_minutes",
        "escalate_to_family",
        "quiet_hours_enabled",
        "quiet_start",
        "quiet_end",
    ):
        setattr(row, field, getattr(req, field))
    ctx.db.commit()
    ctx.db.refresh(row)
    events.publish(ctx.family_id, events.VOICE_CHANGED, {"settings_user_id": parent.id})
    return voice_alarm.settings_dict(row)


def _plan_json(plan: Dict) -> Dict:
    plan = dict(plan)
    plan["generated_at"] = _iso(plan["generated_at"])
    plan["valid_until"] = _iso(plan["valid_until"])
    conf = dict(plan["settings"])
    conf["updated_at"] = _iso(conf.get("updated_at"))
    plan["settings"] = conf
    plan["items"] = [{**item, "due_at": _iso(item["due_at"])} for item in plan["items"]]
    return plan


@router.get("/family/{family_id}/voice/alarm-plan")
def alarm_plan(hours: int = Query(48, ge=1, le=168), ctx: FamilyContext = Depends(family_ctx)):
    """Upcoming reminders for the calling parent's device, with the voice that should speak each one."""
    parent = _require_parent(ctx)
    return _plan_json(voice_alarm.build_plan(ctx.db, ctx.family_id, parent, hours=hours))


@router.post("/family/{family_id}/voice/alarm-plan/render")
def render_reminder(body: Dict[str, str], ctx: FamilyContext = Depends(family_ctx)):
    """Render one planned reminder in a consented custom voice (DOR's own template text only)."""
    parent = _require_parent(ctx)
    key = (body or {}).get("key") or ""
    plan = voice_alarm.build_plan(ctx.db, ctx.family_id, parent, hours=168)
    item = next((i for i in plan["items"] if i["key"] == key), None)
    if not item:
        raise HTTPException(status_code=404, detail="That reminder isn't in the upcoming plan")
    speech = item["speech"]
    if not speech["render_available"]:
        raise HTTPException(
            status_code=409,
            detail={"code": "RENDER_NOT_AVAILABLE", "message": "This reminder uses recorded phrases and the phone voice instead"},
        )
    profile = _profile(ctx, speech["profile_id"])
    ck = voice_alarm.cache_key(profile.id, speech["full_text"])
    cached = next((c for c in profile.clips if c.kind == "GENERATED" and c.cache_key == ck), None)
    if cached:
        data = voice_vault.load(cached.storage_path)
        mime = cached.mime_type
    else:
        try:
            data, mime = voice_synthesis.render(profile.synthesis_voice_id, speech["full_text"])
        except voice_synthesis.SynthesisUnavailable as exc:
            raise HTTPException(status_code=503, detail=str(exc))
        except voice_synthesis.SynthesisError as exc:
            raise HTTPException(status_code=502, detail=str(exc))
        path, digest = voice_vault.store(ctx.family_id, profile.id, data)
        ctx.db.add(
            models.VoiceClip(
                profile_id=profile.id,
                family_id=ctx.family_id,
                kind=models.VoiceClipKind.GENERATED.value,
                cache_key=ck,
                transcript=speech["full_text"][:300],
                storage_path=path,
                mime_type=mime,
                size_bytes=len(data),
                sha256=digest,
            )
        )
        ctx.db.commit()
    return Response(content=data, media_type=mime, headers={"Cache-Control": "private, no-store", "X-Voice-Profile": profile.id})


# ─── Alarm events (from the parent's device) ─────────────────────

_CATEGORY_NOUN = {"MEDICATION": "medicine reminder", "APPOINTMENT": "appointment reminder", "FAMILY_REMINDER": "family reminder", "CHECK_IN": "check-in"}


@router.post("/family/{family_id}/voice/alarm-events", response_model=schemas.VoiceAlarmEventResponse, status_code=201)
def record_alarm_event(req: schemas.VoiceAlarmEventCreate, ctx: FamilyContext = Depends(family_ctx)):
    parent = _require_parent(ctx)
    existing = (
        ctx.db.query(models.VoiceAlarmEvent)
        .filter(models.VoiceAlarmEvent.user_id == parent.id, models.VoiceAlarmEvent.client_id == req.client_id)
        .first()
    )
    if existing:  # retries from an offline queue must not duplicate events or escalations
        return _event_response(existing, parent.name)
    occurred = req.occurred_at or utcnow()
    row = models.VoiceAlarmEvent(
        family_id=ctx.family_id,
        user_id=parent.id,
        reminder_key=req.reminder_key,
        category=req.category,
        action=req.action,
        profile_id=req.profile_id,
        detail=req.detail,
        client_id=req.client_id,
        occurred_at=occurred,
    )
    ctx.db.add(row)
    ctx.db.commit()
    ctx.db.refresh(row)
    if req.action in ("COMPLETED", "DISMISSED", "SNOOZED"):
        activity.touch(ctx.db, ctx.family_id, parent, "Answered a reminder")

    if req.action == "ESCALATED":
        conf = voice_alarm.get_settings(ctx.db, ctx.family_id, parent.id)
        if conf.escalate_to_family:
            first = parent.name.split()[0]
            when = format_local(occurred)
            for uid in family_user_ids(ctx.db, ctx.family_id, exclude=[parent.id]):
                member = ctx.db.query(models.User).filter(models.User.id == uid).first()
                restricted = req.category == "MEDICATION" and not has_module_access(
                    ctx.db, ctx.family_id, member, models.PermissionModule.MEDICATIONS
                )
                noun = "a reminder" if restricted else f"a {_CATEGORY_NOUN[req.category]}"
                notify_users(
                    ctx.db,
                    ctx.family_id,
                    [uid],
                    kind="VOICE_ALARM",
                    title=f"{first} hasn't responded to {noun}",
                    body=f"The {when} reminder rang {conf.repeat_count + 1} time(s). You may want to call {first}.",
                    severity="IMPORTANT",
                    high_priority=True,
                )
            add_timeline_event(
                ctx.db, ctx.family_id, "REMINDER", f"{first} didn't respond to a reminder", f"{when} · family notified", "IMPORTANT", parent.id
            )
    events.publish(ctx.family_id, events.VOICE_ALARM_EVENT, {"action": req.action, "category": req.category})
    return _event_response(row, parent.name)


def _event_response(row: models.VoiceAlarmEvent, name: Optional[str]) -> schemas.VoiceAlarmEventResponse:
    return schemas.VoiceAlarmEventResponse(
        id=row.id,
        reminder_key=row.reminder_key,
        category=row.category,
        action=row.action,
        profile_id=row.profile_id,
        detail=row.detail,
        occurred_at=row.occurred_at,
        user_name=name,
    )


@router.get("/family/{family_id}/voice/alarm-events", response_model=List[schemas.VoiceAlarmEventResponse])
def list_alarm_events(limit: int = Query(30, ge=1, le=100), ctx: FamilyContext = Depends(family_ctx)):
    user = _user(ctx)
    query = ctx.db.query(models.VoiceAlarmEvent).filter(models.VoiceAlarmEvent.family_id == ctx.family_id)
    if not _is_parent(user) and not has_module_access(ctx.db, ctx.family_id, user, models.PermissionModule.MEDICATIONS):
        query = query.filter(models.VoiceAlarmEvent.category != "MEDICATION")
    names = _names(ctx.db, ctx.family_id)
    rows = query.order_by(models.VoiceAlarmEvent.occurred_at.desc()).limit(limit).all()
    return [_event_response(r, names.get(r.user_id)) for r in rows]


# ─── Family reminders ────────────────────────────────────────────

@router.get("/family/{family_id}/reminders", response_model=List[schemas.FamilyReminderResponse])
def list_reminders(include_done: bool = False, ctx: FamilyContext = Depends(family_ctx)):
    query = ctx.db.query(models.FamilyReminder).filter(
        models.FamilyReminder.family_id == ctx.family_id, models.FamilyReminder.is_active == True  # noqa: E712
    )
    if not include_done:
        query = query.filter(models.FamilyReminder.completed_at.is_(None))
    return query.order_by(models.FamilyReminder.due_at.asc()).all()


@router.post("/family/{family_id}/reminders", response_model=schemas.FamilyReminderResponse, status_code=201)
def create_reminder(req: schemas.FamilyReminderCreate, ctx: FamilyContext = Depends(family_ctx)):
    user = _user(ctx)
    if req.repeat == "NONE" and req.due_at <= utcnow():
        raise HTTPException(status_code=422, detail="Choose a time in the future")
    row = models.FamilyReminder(
        family_id=ctx.family_id,
        created_by=user.id,
        title=req.title.strip(),
        note=(req.note or "").strip() or None,
        due_at=req.due_at,
        repeat=req.repeat,
    )
    ctx.db.add(row)
    ctx.db.commit()
    ctx.db.refresh(row)
    add_timeline_event(
        ctx.db, ctx.family_id, "REMINDER", f"Reminder set: {row.title}", f"{format_local(row.due_at, '%d %b, %I:%M %p')} · by {user.name.split()[0]}", "INFO", user.id
    )
    events.publish(ctx.family_id, events.REMINDERS_CHANGED, {"reminder_id": row.id})
    return row


def _reminder(ctx: FamilyContext, reminder_id: str) -> models.FamilyReminder:
    row = (
        ctx.db.query(models.FamilyReminder)
        .filter(models.FamilyReminder.id == reminder_id, models.FamilyReminder.family_id == ctx.family_id)
        .first()
    )
    if not row or not row.is_active:
        raise HTTPException(status_code=404, detail="Reminder not found")
    return row


@router.post("/family/{family_id}/reminders/{reminder_id}/complete", response_model=schemas.FamilyReminderResponse)
def complete_reminder(reminder_id: str, ctx: FamilyContext = Depends(family_ctx)):
    user = _user(ctx)
    row = _reminder(ctx, reminder_id)
    if not (_is_parent(user) or row.created_by == user.id):
        raise HTTPException(status_code=403, detail="Only a parent or the person who set this reminder can complete it")
    if row.repeat == "NONE":
        if row.completed_at:
            return row
        row.completed_at = utcnow()
        row.completed_by = user.id
    ctx.db.commit()
    ctx.db.refresh(row)
    add_timeline_event(ctx.db, ctx.family_id, "REMINDER", f"Done: {row.title}", f"Marked done by {user.name.split()[0]}", "INFO", user.id)
    events.publish(ctx.family_id, events.REMINDERS_CHANGED, {"reminder_id": row.id})
    return row


@router.delete("/family/{family_id}/reminders/{reminder_id}", status_code=204)
def delete_reminder(reminder_id: str, ctx: FamilyContext = Depends(family_ctx)):
    user = _user(ctx)
    row = _reminder(ctx, reminder_id)
    if not (_is_parent(user) or row.created_by == user.id):
        raise HTTPException(status_code=403, detail="Only a parent or the person who set this reminder can remove it")
    row.is_active = False
    ctx.db.commit()
    events.publish(ctx.family_id, events.REMINDERS_CHANGED, {"reminder_id": row.id})
    return Response(status_code=204)

