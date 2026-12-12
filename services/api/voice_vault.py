"""Encrypted storage for Family Voice recordings.

Every voice clip is encrypted with Fernet (AES-128-CBC + HMAC-SHA256) before it touches disk,
so a copied uploads folder or backup does not expose anyone's voice. The key comes from
VOICE_ENCRYPTION_KEY, or is derived from SECRET_KEY with HKDF when that is unset (development).
"""
import base64
import hashlib
import logging
import os
import uuid
from functools import lru_cache
from typing import Optional, Tuple

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from config import settings

logger = logging.getLogger("dor.voice_vault")


class VoiceVaultError(Exception):
    pass


@lru_cache()
def _fernet() -> Fernet:
    configured = (settings.voice_encryption_key or "").strip()
    if configured:
        try:
            return Fernet(configured.encode())
        except (ValueError, TypeError) as exc:
            raise VoiceVaultError("VOICE_ENCRYPTION_KEY must be a urlsafe base64 32-byte Fernet key") from exc
    derived = HKDF(algorithm=hashes.SHA256(), length=32, salt=b"dor-family-voice-v1", info=b"voice-clips").derive(
        settings.secret_key.encode()
    )
    return Fernet(base64.urlsafe_b64encode(derived))


def _folder(family_id: str, profile_id: str) -> str:
    folder = os.path.join(settings.upload_dir, family_id, "family-voice", profile_id)
    os.makedirs(folder, exist_ok=True)
    return folder


def store(family_id: str, profile_id: str, data: bytes) -> Tuple[str, str]:
    """Encrypt and persist audio. Returns (storage_path, sha256 of the plaintext)."""
    digest = hashlib.sha256(data).hexdigest()
    path = os.path.join(_folder(family_id, profile_id), f"{uuid.uuid4()}.enc")
    token = _fernet().encrypt(data)
    with open(path, "wb") as fh:
        fh.write(token)
    return path, digest


def load(path: str) -> bytes:
    try:
        with open(path, "rb") as fh:
            return _fernet().decrypt(fh.read())
    except FileNotFoundError as exc:
        raise VoiceVaultError("Recording not found") from exc
    except InvalidToken as exc:
        logger.error("Voice clip at %s failed integrity check", path)
        raise VoiceVaultError("Recording could not be decrypted") from exc


def erase(path: Optional[str]) -> None:
    """Overwrite then remove a stored clip (best effort on SSDs, but never leaves plaintext)."""
    if not path or not os.path.isfile(path):
        return
    try:
        size = os.path.getsize(path)
        with open(path, "r+b") as fh:
            fh.write(os.urandom(size))
            fh.flush()
        os.remove(path)
    except OSError:
        logger.exception("Could not erase voice clip %s", path)


def erase_profile_folder(family_id: str, profile_id: str) -> None:
    folder = os.path.join(settings.upload_dir, family_id, "family-voice", profile_id)
    if not os.path.isdir(folder):
        return
    for name in os.listdir(folder):
        erase(os.path.join(folder, name))
    try:
        os.rmdir(folder)
    except OSError:
        pass


def audio_kind(data: bytes) -> Optional[str]:
    """Recognise the audio containers that browsers and phones record."""
    if data.startswith(b"\x1a\x45\xdf\xa3"):
        return "audio/webm"
    if data.startswith(b"OggS"):
        return "audio/ogg"
    if data[4:8] == b"ftyp":
        return "audio/mp4"
    if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
        return "audio/wav"
    if data.startswith(b"ID3") or data[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"):
        return "audio/mpeg"
    if data[:2] in (b"\xff\xf1", b"\xff\xf9"):
        return "audio/aac"
    if data.startswith(b"#!AMR"):
        return "audio/amr"
    return None
