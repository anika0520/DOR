"""Consent-based custom voice synthesis for Family Voice reminders.

Disabled unless VOICE_CLONING_ENABLED=true and ELEVENLABS_API_KEY is configured. Even then a voice is
only created when the voice owner has given separate, explicit synthesis consent, and the server only
ever renders DOR's own reminder templates with it — never arbitrary text supplied by a client.
When synthesis is unavailable DOR uses the owner's recorded phrases plus the phone's ordinary
speech voice for variable details, and labels that voice as the phone's.
"""
import logging
from typing import List, Optional, Tuple

import httpx

from config import settings

logger = logging.getLogger("dor.voice_synthesis")

PROVIDER = "elevenlabs"
_BASE = "https://api.elevenlabs.io/v1"


class SynthesisUnavailable(Exception):
    pass


class SynthesisError(Exception):
    pass


def available() -> bool:
    return bool(settings.voice_cloning_enabled and settings.elevenlabs_api_key)


def unavailable_reason() -> Optional[str]:
    if not settings.voice_cloning_enabled:
        return "Custom voice synthesis is turned off for this DOR installation"
    if not settings.elevenlabs_api_key:
        return "No voice synthesis provider is configured"
    return None


def _headers() -> dict:
    return {"xi-api-key": settings.elevenlabs_api_key or ""}


def create_voice(name: str, samples: List[Tuple[str, bytes, str]], consent_note: str) -> str:
    """Create a provider voice from the owner's own samples. Returns the provider voice id."""
    if not available():
        raise SynthesisUnavailable(unavailable_reason())
    files = [("files", (filename, data, mime)) for filename, data, mime in samples]
    try:
        res = httpx.post(
            f"{_BASE}/voices/add",
            data={"name": name[:80], "description": consent_note[:400], "labels": '{"source":"dor-family-voice"}'},
            files=files,
            headers=_headers(),
            timeout=60,
        )
        res.raise_for_status()
        voice_id = res.json()["voice_id"]
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        logger.warning("Voice creation failed: %s", exc)
        raise SynthesisError("The voice service could not create this voice. Recorded phrases still work.") from exc
    return voice_id


def delete_voice(voice_id: Optional[str]) -> bool:
    """Remove a provider voice. Returns False when the provider could not be reached (caller logs it)."""
    if not voice_id or not settings.elevenlabs_api_key:
        return True
    try:
        res = httpx.delete(f"{_BASE}/voices/{voice_id}", headers=_headers(), timeout=20)
        return res.status_code < 400 or res.status_code == 404
    except httpx.HTTPError:
        logger.warning("Could not delete provider voice %s", voice_id)
        return False


def render(voice_id: str, text: str) -> Tuple[bytes, str]:
    if not available():
        raise SynthesisUnavailable(unavailable_reason())
    try:
        res = httpx.post(
            f"{_BASE}/text-to-speech/{voice_id}",
            json={"text": text, "model_id": settings.elevenlabs_model},
            headers={**_headers(), "Accept": "audio/mpeg"},
            timeout=45,
        )
        res.raise_for_status()
    except httpx.HTTPError as exc:
        raise SynthesisError("The voice service could not render this reminder") from exc
    if not res.content:
        raise SynthesisError("The voice service returned no audio")
    return res.content, "audio/mpeg"
