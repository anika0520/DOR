import os
import uuid
from typing import List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

import activity
import events
import models
import schemas
from config import settings
from deps import FamilyContext, family_ctx
from notifications.service import family_user_ids, notify_users
from timeline import add_timeline_event

router = APIRouter(tags=["messages"])


def _audio_kind(data: bytes) -> Optional[str]:
    """Return a file extension for recognised audio containers (browser + mobile recorders)."""
    if data.startswith(b"\x1a\x45\xdf\xa3"):
        return ".webm"
    if data.startswith(b"OggS"):
        return ".ogg"
    if data[4:8] == b"ftyp":
        return ".m4a"
    if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
        return ".wav"
    if data.startswith(b"ID3") or data[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"):
        return ".mp3"
    if data[:2] in (b"\xff\xf1", b"\xff\xf9"):
        return ".aac"
    if data.startswith(b"#!AMR"):
        return ".amr"
    return None


_MIME = {".webm": "audio/webm", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".aac": "audio/aac", ".amr": "audio/amr"}


def _to_response(row: models.FamilyMessage) -> schemas.FamilyMessageResponse:
    return schemas.FamilyMessageResponse(
        id=row.id,
        family_id=row.family_id,
        sender_id=row.sender_id,
        sender_name=row.sender.name if row.sender else "Unknown",
        sender_role=row.sender.role if row.sender else "CHILD",
        message_type=row.message_type,
        content=row.content,
        audio_url=row.audio_url,
        created_at=row.created_at,
    )


def _sender(ctx: FamilyContext) -> models.User:
    if not ctx.user:
        raise HTTPException(status_code=401, detail="Sign in to send messages")
    return ctx.user


def _announce(db: Session, ctx: FamilyContext, row: models.FamilyMessage, preview: str) -> None:
    sender = ctx.user
    activity.touch(db, ctx.family_id, sender, "Sent a message")
    events.publish(
        ctx.family_id,
        events.MESSAGE_CREATED,
        {"message_id": row.id, "sender_id": sender.id, "sender_name": sender.name, "message_type": row.message_type},
    )
    notify_users(
        db,
        ctx.family_id,
        family_user_ids(db, ctx.family_id, exclude=[sender.id]),
        kind="MESSAGE",
        title=f"{sender.name.split()[0]}: new message",
        body=preview,
    )


@router.get("/family/{family_id}/messages", response_model=List[schemas.FamilyMessageResponse])
def list_messages(limit: int = Query(50, ge=1, le=200), ctx: FamilyContext = Depends(family_ctx)):
    rows = (
        ctx.db.query(models.FamilyMessage)
        .filter(models.FamilyMessage.family_id == ctx.family_id)
        .order_by(models.FamilyMessage.created_at.desc())
        .limit(limit)
        .all()
    )
    return [_to_response(r) for r in reversed(rows)]


def _existing(ctx: FamilyContext, sender_id: str, client_id: Optional[str]) -> Optional[models.FamilyMessage]:
    if not client_id:
        return None
    return (
        ctx.db.query(models.FamilyMessage)
        .filter(
            models.FamilyMessage.family_id == ctx.family_id,
            models.FamilyMessage.sender_id == sender_id,
            models.FamilyMessage.client_id == client_id,
        )
        .first()
    )


@router.post("/family/{family_id}/messages", response_model=schemas.FamilyMessageResponse, status_code=201)
def send_text_message(req: schemas.FamilyMessageCreate, ctx: FamilyContext = Depends(family_ctx)):
    sender = _sender(ctx)
    duplicate = _existing(ctx, sender.id, req.client_id)
    if duplicate:
        return _to_response(duplicate)
    row = models.FamilyMessage(
        family_id=ctx.family_id,
        sender_id=sender.id,
        message_type=models.MessageType.TEXT.value,
        content=req.content.strip(),
        client_id=req.client_id,
    )
    ctx.db.add(row)
    ctx.db.commit()
    ctx.db.refresh(row)
    _announce(ctx.db, ctx, row, row.content[:120])
    return _to_response(row)


@router.post("/family/{family_id}/presence", response_model=schemas.FamilyMessageResponse, status_code=201)
def send_presence(req: schemas.PresenceCreate, ctx: FamilyContext = Depends(family_ctx)):
    """A small moment of warmth ("Thinking of you, Maa") that shows up prominently for the recipient."""
    sender = _sender(ctx)
    duplicate = _existing(ctx, sender.id, req.client_id)
    if duplicate:
        return _to_response(duplicate)
    row = models.FamilyMessage(
        family_id=ctx.family_id,
        sender_id=sender.id,
        message_type=models.MessageType.PRESENCE.value,
        content=req.content.strip(),
        client_id=req.client_id,
    )
    ctx.db.add(row)
    ctx.db.commit()
    ctx.db.refresh(row)
    first = sender.name.split()[0]
    activity.touch(ctx.db, ctx.family_id, sender, "Sent love")
    add_timeline_event(ctx.db, ctx.family_id, "MESSAGE", f"{first} sent presence", row.content, "INFO", sender.id)
    events.publish(
        ctx.family_id,
        events.MESSAGE_CREATED,
        {"message_id": row.id, "sender_id": sender.id, "sender_name": sender.name, "message_type": row.message_type},
    )
    notify_users(
        ctx.db,
        ctx.family_id,
        family_user_ids(ctx.db, ctx.family_id, exclude=[sender.id]),
        kind="PRESENCE",
        title=f"{first} is thinking of you",
        body=row.content,
        high_priority=True,
    )
    return _to_response(row)


@router.post("/family/{family_id}/messages/voice", response_model=schemas.FamilyMessageResponse, status_code=201)
def send_voice_note(
    audio: UploadFile = File(...),
    caption: Optional[str] = Form(default=None),
    ctx: FamilyContext = Depends(family_ctx),
):
    sender = _sender(ctx)
    data = audio.file.read(settings.max_audio_bytes + 1)
    if not data:
        raise HTTPException(status_code=400, detail="Empty audio upload")
    if len(data) > settings.max_audio_bytes:
        raise HTTPException(status_code=413, detail=f"Voice note exceeds {settings.max_audio_mb} MB")
    ext = _audio_kind(data)
    if not ext:
        raise HTTPException(status_code=415, detail="Unsupported audio format")

    message_id = str(uuid.uuid4())
    folder = os.path.join(settings.upload_dir, ctx.family_id, "voice")
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, f"{message_id}{ext}")
    with open(path, "wb") as fh:
        fh.write(data)

    row = models.FamilyMessage(
        id=message_id,
        family_id=ctx.family_id,
        sender_id=sender.id,
        message_type=models.MessageType.AUDIO.value,
        content=(caption or "").strip()[:500] or None,
        audio_url=f"/family/{ctx.family_id}/messages/{message_id}/audio",
        audio_path=path,
        audio_mime=_MIME[ext],
    )
    ctx.db.add(row)
    ctx.db.commit()
    ctx.db.refresh(row)
    _announce(ctx.db, ctx, row, "Sent a voice note")
    return _to_response(row)


@router.get("/family/{family_id}/messages/{message_id}/audio")
def get_voice_note(message_id: str, ctx: FamilyContext = Depends(family_ctx)):
    row = (
        ctx.db.query(models.FamilyMessage)
        .filter(
            models.FamilyMessage.id == message_id,
            models.FamilyMessage.family_id == ctx.family_id,
            models.FamilyMessage.message_type == models.MessageType.AUDIO.value,
        )
        .first()
    )
    if not row or not row.audio_path or not os.path.isfile(row.audio_path):
        raise HTTPException(status_code=404, detail="Voice note not found")
    return FileResponse(row.audio_path, media_type=row.audio_mime or "audio/webm", headers={"Cache-Control": "private, no-store"})
