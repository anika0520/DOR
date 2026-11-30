"""Speech-to-text and text-to-speech provider adapters (OpenAI, Gemini, ElevenLabs, Google Cloud)."""
import base64
import logging
from typing import Optional, Tuple

import httpx

from config import settings

logger = logging.getLogger("dor.voice")

GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"


class VoiceUnavailable(Exception):
    """No provider is configured for the requested capability."""


class VoiceProviderError(Exception):
    """A configured provider rejected the request."""


def _iso639_1(language: Optional[str]) -> Optional[str]:
    return language.split("-")[0].lower() if language else None


# ─── Speech to text ──────────────────────────────────────────────

def stt_provider() -> Optional[str]:
    choice = (settings.stt_provider or "auto").lower()
    if choice in ("auto", "openai") and settings.openai_api_key:
        return "openai"
    if choice in ("auto", "gemini") and settings.gemini_api_key:
        return "gemini"
    return None


def transcribe(audio: bytes, filename: str, content_type: str, language: Optional[str]) -> Tuple[str, str]:
    provider = stt_provider()
    if provider is None:
        raise VoiceUnavailable("No speech-to-text provider is configured (set OPENAI_API_KEY or GEMINI_API_KEY)")
    try:
        if provider == "openai":
            data = {"model": settings.openai_stt_model, "response_format": "json"}
            lang = _iso639_1(language)
            if lang:
                data["language"] = lang
            res = httpx.post(
                f"{settings.openai_base_url.rstrip('/')}/audio/transcriptions",
                data=data,
                files={"file": (filename or "audio.webm", audio, content_type or "application/octet-stream")},
                headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                timeout=60,
            )
            res.raise_for_status()
            return res.json().get("text", "").strip(), "openai"

        body = {
            "contents": [
                {
                    "parts": [
                        {"text": "Transcribe this audio verbatim in its original language. Output only the transcript."},
                        {"inline_data": {"mime_type": content_type, "data": base64.b64encode(audio).decode()}},
                    ]
                }
            ]
        }
        res = httpx.post(
            f"{GEMINI_BASE}/models/{settings.gemini_model}:generateContent",
            json=body,
            headers={"x-goog-api-key": settings.gemini_api_key or ""},
            timeout=60,
        )
        res.raise_for_status()
        parts = res.json()["candidates"][0]["content"]["parts"]
        return "".join(p.get("text", "") for p in parts).strip(), "gemini"
    except (httpx.HTTPError, KeyError, IndexError, ValueError) as exc:
        logger.warning("STT via %s failed: %s", provider, exc)
        raise VoiceProviderError("Speech recognition failed") from exc


# ─── Text to speech ──────────────────────────────────────────────

def tts_provider() -> Optional[str]:
    choice = (settings.tts_provider or "auto").lower()
    if choice in ("auto", "elevenlabs") and settings.elevenlabs_api_key:
        return "elevenlabs"
    if choice in ("auto", "openai") and settings.openai_api_key:
        return "openai"
    if choice in ("auto", "google") and settings.google_cloud_api_key:
        return "google"
    return None


def synthesize(text: str, language: Optional[str], voice: Optional[str]) -> Tuple[bytes, str, str]:
    """Returns (audio bytes, media type, provider)."""
    provider = tts_provider()
    if provider is None:
        raise VoiceUnavailable("No text-to-speech provider is configured (set ELEVENLABS_API_KEY, OPENAI_API_KEY or GOOGLE_CLOUD_API_KEY)")
    try:
        if provider == "elevenlabs":
            res = httpx.post(
                f"https://api.elevenlabs.io/v1/text-to-speech/{voice or settings.elevenlabs_voice_id}",
                json={"text": text, "model_id": settings.elevenlabs_model},
                headers={"xi-api-key": settings.elevenlabs_api_key or "", "Accept": "audio/mpeg"},
                timeout=60,
            )
            res.raise_for_status()
            return res.content, "audio/mpeg", provider

        if provider == "openai":
            res = httpx.post(
                f"{settings.openai_base_url.rstrip('/')}/audio/speech",
                json={
                    "model": settings.openai_tts_model,
                    "input": text,
                    "voice": voice or settings.openai_tts_voice,
                    "response_format": "mp3",
                },
                headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                timeout=60,
            )
            res.raise_for_status()
            return res.content, "audio/mpeg", provider

        res = httpx.post(
            "https://texttospeech.googleapis.com/v1/text:synthesize",
            params={"key": settings.google_cloud_api_key},
            json={
                "input": {"text": text},
                "voice": {"languageCode": language or "hi-IN", "name": voice} if voice else {"languageCode": language or "hi-IN"},
                "audioConfig": {"audioEncoding": "MP3"},
            },
            timeout=60,
        )
        res.raise_for_status()
        return base64.b64decode(res.json()["audioContent"]), "audio/mpeg", provider
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        logger.warning("TTS via %s failed: %s", provider, exc)
        raise VoiceProviderError("Speech synthesis failed") from exc
