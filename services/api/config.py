"""
DOR centralised configuration.

All runtime configuration is loaded from environment variables (or services/api/.env)
and validated once at import time. Production deployments fail fast on unsafe values.
"""
import os
from functools import lru_cache
from typing import List, Optional

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

INSECURE_DEFAULT_SECRET = "dor-dev-secret-key-change-in-production"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=os.path.join(BASE_DIR, ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # ── Core ────────────────────────────────────────────────────
    environment: str = "development"  # development | test | production
    secret_key: str = INSECURE_DEFAULT_SECRET
    token_expire_hours: int = 72
    log_level: str = "INFO"
    log_json: bool = True
    timezone: str = "Asia/Kolkata"

    # Derived defaults (None => computed from `environment`)
    require_auth: Optional[bool] = None
    demo_mode: Optional[bool] = None
    auto_create_tables: Optional[bool] = None
    run_embedded_scheduler: Optional[bool] = None

    # ── Database / cache ────────────────────────────────────────
    database_url: Optional[str] = None
    redis_url: Optional[str] = None

    # ── CORS / security ─────────────────────────────────────────
    cors_origins: str = "http://localhost:3000,http://localhost:8081"
    production_domain: Optional[str] = None
    rate_limit_enabled: bool = True
    otp_rate_limit: str = "5/minute"

    # ── OTP ─────────────────────────────────────────────────────
    otp_ttl_seconds: int = 300
    otp_max_attempts: int = 5
    demo_otp: str = "123456"

    # ── SMS ─────────────────────────────────────────────────────
    sms_provider: str = "auto"  # auto | console | twilio | fast2sms
    twilio_account_sid: Optional[str] = None
    twilio_auth_token: Optional[str] = None
    twilio_from_number: Optional[str] = None
    fast2sms_api_key: Optional[str] = None

    # ── LLM / AI ────────────────────────────────────────────────
    llm_provider: str = "auto"  # auto | gemini | openai | local
    gemini_api_key: Optional[str] = None
    gemini_model: str = "gemini-2.5-flash"
    openai_api_key: Optional[str] = None
    openai_model: str = "gpt-4o-mini"
    openai_base_url: str = "https://api.openai.com/v1"
    ai_memory_turns: int = 20

    # ── Semantic search / embeddings ────────────────────────────
    embedding_provider: str = "auto"  # auto | openai | gemini | local
    openai_embedding_model: str = "text-embedding-3-small"
    gemini_embedding_model: str = "gemini-embedding-001"
    embedding_dimensions: int = 1536
    embedding_min_score: Optional[float] = None  # None => 0.05 for local, 0.25 for cloud models
    chunk_size_chars: int = 800
    chunk_overlap_chars: int = 120
    use_pgvector: bool = False  # opt in when PostgreSQL has the `vector` extension

    # ── Location ────────────────────────────────────────────────
    default_geofence_radius_m: int = 200
    location_stale_minutes: int = 30

    # ── Voice ───────────────────────────────────────────────────
    stt_provider: str = "auto"  # auto | openai | gemini
    tts_provider: str = "auto"  # auto | elevenlabs | openai | google
    openai_stt_model: str = "whisper-1"
    openai_tts_model: str = "tts-1"
    openai_tts_voice: str = "alloy"
    elevenlabs_api_key: Optional[str] = None
    elevenlabs_voice_id: str = "21m00Tcm4TlvDq8ikWAM"
    elevenlabs_model: str = "eleven_multilingual_v2"
    google_cloud_api_key: Optional[str] = None

    # ── Push notifications ──────────────────────────────────────
    fcm_service_account_file: Optional[str] = None
    expo_access_token: Optional[str] = None
    vapid_public_key: Optional[str] = None
    vapid_private_key: Optional[str] = None
    vapid_subject: str = "mailto:ops@dor.family"

    # ── WhatsApp / IVR escalation ───────────────────────────────
    whatsapp_phone_number_id: Optional[str] = None
    whatsapp_access_token: Optional[str] = None
    whatsapp_api_version: str = "v20.0"
    whatsapp_template_name: Optional[str] = None
    whatsapp_template_lang: str = "en"
    sos_escalation_minutes: int = 10

    # ── Payments ────────────────────────────────────────────────
    razorpay_key_id: Optional[str] = None
    razorpay_key_secret: Optional[str] = None

    # ── Storage ─────────────────────────────────────────────────
    upload_dir: str = os.path.join(BASE_DIR, "uploads")
    max_upload_mb: int = 10
    max_audio_mb: int = 5

    # ── Family Voice Alarm ──────────────────────────────────────
    # Recordings are encrypted at rest with this key (Fernet / AES). When unset a key is derived
    # from SECRET_KEY; production should set a dedicated, separately rotated key.
    voice_encryption_key: Optional[str] = None
    # Custom voice synthesis (voice cloning) is OFF unless explicitly enabled AND a provider key exists.
    voice_cloning_enabled: bool = False
    max_voice_clip_mb: int = 3
    max_voice_clips_per_profile: int = 24

    # ── Derived helpers ─────────────────────────────────────────
    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def is_test(self) -> bool:
        return self.environment == "test"

    @property
    def cors_origin_list(self) -> List[str]:
        origins = [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]
        if self.production_domain:
            origins.extend(
                o.strip().rstrip("/") for o in self.production_domain.split(",") if o.strip()
            )
        return sorted(set(origins))

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @property
    def max_audio_bytes(self) -> int:
        return self.max_audio_mb * 1024 * 1024

    @model_validator(mode="after")
    def _apply_environment_defaults(self) -> "Settings":
        if self.environment not in ("development", "test", "production"):
            raise ValueError("ENVIRONMENT must be one of: development, test, production")

        prod = self.environment == "production"
        if self.require_auth is None:
            self.require_auth = prod
        if self.demo_mode is None:
            self.demo_mode = not prod
        if self.auto_create_tables is None:
            self.auto_create_tables = not prod
        if self.run_embedded_scheduler is None:
            self.run_embedded_scheduler = self.environment == "development" and not self.redis_url

        if prod:
            if self.secret_key == INSECURE_DEFAULT_SECRET or len(self.secret_key) < 32:
                raise ValueError("SECRET_KEY must be set to a random string of 32+ characters in production")
            if self.demo_mode:
                raise ValueError("DEMO_MODE must be disabled in production")
            if not self.require_auth:
                raise ValueError("REQUIRE_AUTH must be enabled in production")
            if not self.database_url:
                raise ValueError("DATABASE_URL must be set in production")
            if any(o.startswith("*") for o in self.cors_origin_list):
                raise ValueError("Wildcard CORS origins are not allowed in production")
        return self


@lru_cache()
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
