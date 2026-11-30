from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile

import schemas
import speech
from ai_engine import engine
from config import settings
from deps import FamilyContext, family_ctx
from ratelimit import limiter

router = APIRouter(tags=["ai"])

ALLOWED_AUDIO_PREFIXES = ("audio/", "video/webm", "video/mp4", "application/octet-stream")


@router.get("/capabilities")
def capabilities():
    """Which intelligent features are backed by a cloud provider (no secrets exposed)."""
    return {
        "llm": engine.select_provider() or "local",
        "stt": speech.stt_provider(),
        "tts": speech.tts_provider(),
        "sms": settings.sms_provider,
        "demo_mode": bool(settings.demo_mode),
        "realtime": True,
    }


@router.post("/family/{family_id}/ai/chat", response_model=schemas.AIChatResponse)
@limiter.limit("60/minute")
def ai_chat(request: Request, req: schemas.AIChatRequest, ctx: FamilyContext = Depends(family_ctx)):
    result = engine.chat(
        ctx.db,
        ctx.family_id,
        ctx.user,
        req.message,
        session_id=req.session_id,
        language=req.language or (ctx.user.language_preference if ctx.user else None),
    )
    return schemas.AIChatResponse(
        response=result.response,
        actions_taken=result.actions,
        context_used=result.context,
        session_id=result.session_id,
        provider=result.provider,
    )


@router.post("/family/{family_id}/voice/stt", response_model=schemas.STTResponse)
@limiter.limit("30/minute")
def speech_to_text(
    request: Request,
    audio: UploadFile = File(...),
    language: Optional[str] = Form(default=None),
    ctx: FamilyContext = Depends(family_ctx),
):
    content_type = (audio.content_type or "").lower()
    if not content_type.startswith(ALLOWED_AUDIO_PREFIXES):
        raise HTTPException(status_code=415, detail="Unsupported audio format")
    data = audio.file.read(settings.max_audio_bytes + 1)
    if len(data) > settings.max_audio_bytes:
        raise HTTPException(status_code=413, detail=f"Audio exceeds {settings.max_audio_mb} MB")
    if not data:
        raise HTTPException(status_code=400, detail="Empty audio upload")
    try:
        text, provider = speech.transcribe(data, audio.filename or "audio.webm", content_type.split(";")[0], language)
    except speech.VoiceUnavailable as exc:
        raise HTTPException(
            status_code=503,
            detail={"code": "VOICE_PROVIDER_UNAVAILABLE", "message": f"{exc}. Use on-device speech recognition instead."},
        )
    except speech.VoiceProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return schemas.STTResponse(text=text, provider=provider, language=language)


@router.post("/family/{family_id}/voice/tts")
@limiter.limit("30/minute")
def text_to_speech(request: Request, req: schemas.TTSRequest, ctx: FamilyContext = Depends(family_ctx)):
    try:
        audio, media_type, provider = speech.synthesize(req.text, req.language, req.voice)
    except speech.VoiceUnavailable as exc:
        raise HTTPException(
            status_code=503,
            detail={"code": "VOICE_PROVIDER_UNAVAILABLE", "message": f"{exc}. Use on-device speech synthesis instead."},
        )
    except speech.VoiceProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return Response(content=audio, media_type=media_type, headers={"X-TTS-Provider": provider, "Cache-Control": "no-store"})
