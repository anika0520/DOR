import re
from datetime import datetime, timezone
from typing import Annotated, Any, Dict, List, Optional

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, PlainSerializer, field_validator

import models
from timeutil import LOCAL_TZ

# API datetimes are exchanged as timezone-aware ISO strings; storage is naive UTC.
# Naive client input is interpreted in the family's local timezone (IST by default).


def _to_utc_naive(value: datetime) -> datetime:
    if value.tzinfo is None:
        value = value.replace(tzinfo=LOCAL_TZ)
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def _serialize_utc(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


UtcIn = Annotated[datetime, AfterValidator(_to_utc_naive)]
UtcOut = Annotated[datetime, PlainSerializer(_serialize_utc, return_type=str, when_used="json")]

# ─── Auth ────────────────────────────────────────────────────────


def normalize_phone(value: str) -> str:
    cleaned = re.sub(r"[^0-9+]", "", value or "")
    if re.fullmatch(r"\d{10}", cleaned):
        cleaned = "+91" + cleaned
    if not re.fullmatch(r"\+?\d{10,14}", cleaned):
        raise ValueError("Invalid phone number format. Provide 10-14 digits.")
    return cleaned


class LoginRequest(BaseModel):
    phone: str = Field(..., min_length=10, max_length=20)

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        return normalize_phone(v)


class LoginResponse(BaseModel):
    message: str
    expires_in: int
    is_demo: bool = False
    otp: Optional[str] = None  # only populated in demo mode


class VerifyRequest(BaseModel):
    phone: str
    otp: str = Field(..., min_length=6, max_length=6, pattern=r"^\d{6}$")
    # Only used when the phone number signs up for the first time
    name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    role: Optional[models.UserRole] = None

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        return normalize_phone(v)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user_id: str
    role: str
    name: str
    family_id: Optional[str] = None


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    phone: str
    role: str
    language_preference: str = "hi"


class ProfileResponse(UserResponse):
    family_id: Optional[str] = None
    family_name: Optional[str] = None


class ProfileUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    language_preference: Optional[str] = Field(default=None, pattern="^(hi|en|bn|ta|te|mr|gu|kn|ml|or|pa)$")


# ─── Family ──────────────────────────────────────────────────────

class CreateFamilyRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    city: Optional[str] = Field(default=None, max_length=100)
    user_id: Optional[str] = None


class JoinFamilyRequest(BaseModel):
    invite_code: str = Field(..., min_length=4, max_length=20)
    user_id: Optional[str] = None


class FamilyResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    city: Optional[str] = None
    invite_code: str
    created_at: Optional[UtcOut] = None


class FamilyMemberResponse(BaseModel):
    user_id: str
    name: str
    phone: str
    role: str


# ─── Medication ──────────────────────────────────────────────────

class MedicationCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    dosage: str = Field(..., min_length=1, max_length=50)
    schedule: str = Field(..., min_length=2, max_length=100)
    reminder_times: Optional[str] = Field(default=None, max_length=100)
    stock: int = Field(default=30, ge=0)


class MedicationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    family_id: Optional[str] = None
    name: str
    dosage: str
    schedule: str
    reminder_times: Optional[str] = None
    is_active: bool
    stock: int
    created_at: Optional[UtcOut] = None


class MedicationEventAction(BaseModel):
    action: str = Field(..., pattern="^(TAKEN|SKIPPED|MISSED)$")
    notes: Optional[str] = Field(default=None, max_length=500)


class MedicationEventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    medication_id: str
    family_id: str
    scheduled_time: UtcOut
    status: str
    actioned_at: Optional[UtcOut] = None
    actioned_by: Optional[str] = None


# ─── Appointments ────────────────────────────────────────────────

class AppointmentCreateRequest(BaseModel):
    doctor_name: str = Field(..., min_length=2, max_length=100)
    specialty: Optional[str] = Field(default=None, max_length=100)
    date: UtcIn
    location: Optional[str] = Field(default=None, max_length=200)
    notes: Optional[str] = Field(default=None, max_length=1000)


class AppointmentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    family_id: Optional[str] = None
    doctor_name: str
    specialty: Optional[str] = None
    date: UtcOut
    location: Optional[str] = None
    status: str
    notes: Optional[str] = None
    created_at: Optional[UtcOut] = None


class UpdateAppointmentStatus(BaseModel):
    status: str = Field(..., pattern="^(UPCOMING|CONFIRMED|IN_PROGRESS|COMPLETED|CANCELLED)$")


# ─── SOS ─────────────────────────────────────────────────────────

class SOSAlertRequest(BaseModel):
    user_id: Optional[str] = None
    note: Optional[str] = Field(default=None, max_length=500)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    source: Optional[str] = Field(default=None, max_length=20)


class SOSAlertResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    family_id: str
    triggered_by: Optional[str] = None
    status: str
    source: Optional[str] = None
    note: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    acknowledged_by: Optional[str] = None
    acknowledged_at: Optional[UtcOut] = None
    resolved_at: Optional[UtcOut] = None
    resolution_notes: Optional[str] = None
    escalation_level: int = 0
    created_at: UtcOut


class SOSResolveRequest(BaseModel):
    resolution_notes: Optional[str] = Field(default=None, max_length=500)


# ─── Timeline / check-ins ────────────────────────────────────────

class TimelineEventCreate(BaseModel):
    event_type: str = Field(..., min_length=2, max_length=50)
    title: str = Field(..., min_length=2, max_length=200)
    description: Optional[str] = Field(default=None, max_length=1000)
    severity: str = Field(default="INFO", pattern="^(INFO|IMPORTANT|CRITICAL)$")


class TimelineEventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    family_id: str
    event_type: str
    title: str
    description: Optional[str] = None
    severity: str
    actor_id: Optional[str] = None
    timestamp: UtcOut


class CheckInRequest(BaseModel):
    mood: Optional[str] = Field(default=None, pattern="^(GREAT|GOOD|OKAY|UNWELL)$")
    note: Optional[str] = Field(default=None, max_length=500)


# ─── Pulse / briefing ────────────────────────────────────────────

class PulseResponse(BaseModel):
    health: str
    medication: str
    medication_detail: str
    appointments: str
    appointment_detail: str
    home: str
    home_detail: Optional[str] = None
    active_alerts: int
    needs_attention: Optional[Dict[str, Any]] = None


class BriefingResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    family_id: str
    briefing_date: str
    adherence_pct: Optional[float] = None
    summary: str
    payload: Optional[Dict[str, Any]] = None
    created_at: UtcOut


# ─── AI ──────────────────────────────────────────────────────────

class AIChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    session_id: Optional[str] = Field(default=None, max_length=64)
    language: Optional[str] = Field(default=None, max_length=10)  # e.g. hi-IN, en-IN, ta-IN


class AIChatResponse(BaseModel):
    response: str
    actions_taken: List[str] = []
    context_used: Optional[Dict[str, Any]] = None
    session_id: Optional[str] = None
    provider: Optional[str] = None


# ─── Voice ───────────────────────────────────────────────────────

class STTResponse(BaseModel):
    text: str
    provider: str
    language: Optional[str] = None


class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=2000)
    language: Optional[str] = Field(default="hi-IN", max_length=10)
    voice: Optional[str] = Field(default=None, max_length=64)


# ─── Documents ───────────────────────────────────────────────────

class DocumentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    family_id: str
    uploaded_by: Optional[str] = None
    title: str
    doc_type: str
    file_url: str
    mime_type: str
    size_bytes: int = 0
    ocr_status: str
    ocr_provider: Optional[str] = None
    ocr_text: Optional[str] = None
    extracted_entities: Optional[Dict[str, Any]] = None
    uploaded_at: UtcOut


class DocumentSearchHit(BaseModel):
    document: DocumentResponse
    score: float
    snippet: str
    chunk_index: Optional[int] = None
    match: str = "keyword"  # semantic | keyword


class ImportMedicationsRequest(BaseModel):
    medication_names: Optional[List[str]] = None  # None => import all detected


# ─── Service concierge ───────────────────────────────────────────

class ServiceRequestCreate(BaseModel):
    service_type: models.ServiceType
    title: Optional[str] = Field(default=None, max_length=200)
    description: Optional[str] = Field(default=None, max_length=1000)
    provider_name: Optional[str] = Field(default=None, max_length=200)
    cost: float = Field(default=0.0, ge=0, le=10_000_000)
    due_date: Optional[UtcIn] = None


class ServiceRequestUpdate(BaseModel):
    status: Optional[models.ServiceStatus] = None
    title: Optional[str] = Field(default=None, max_length=200)
    description: Optional[str] = Field(default=None, max_length=1000)
    provider_name: Optional[str] = Field(default=None, max_length=200)
    cost: Optional[float] = Field(default=None, ge=0, le=10_000_000)


class ServiceRequestResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    family_id: str
    requested_by: Optional[str] = None
    service_type: str
    title: Optional[str] = None
    description: Optional[str] = None
    provider_name: Optional[str] = None
    cost: float = 0.0
    due_date: Optional[UtcOut] = None
    status: str
    payment_reference: Optional[str] = None
    paid_at: Optional[UtcOut] = None
    created_at: UtcOut


class PaymentConfirmRequest(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


class PaymentInitResponse(BaseModel):
    mode: str  # "demo" (instantly settled) or "razorpay" (client must complete checkout)
    status: str
    order_id: Optional[str] = None
    key_id: Optional[str] = None
    amount_paise: Optional[int] = None
    currency: str = "INR"
    request: ServiceRequestResponse


# ─── Care circle ─────────────────────────────────────────────────

class TrustedContactCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    relationship: models.ContactRelationship
    phone: str = Field(..., min_length=10, max_length=20)
    can_receive_sos: bool = False
    address: Optional[str] = Field(default=None, max_length=300)

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        return normalize_phone(v)


class TrustedContactResponse(BaseModel):
    id: str
    family_id: str
    name: str
    relationship: str
    phone: str
    can_receive_sos: bool
    address: Optional[str] = None


# ─── Privacy centre ──────────────────────────────────────────────

class PermissionUpdate(BaseModel):
    grantee_id: str
    module: models.PermissionModule
    can_view: bool = True
    can_edit: bool = True
    is_paused: bool = False


class PermissionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: Optional[str] = None
    grantor_id: str
    grantee_id: str
    module: str
    can_view: bool
    can_edit: bool = False
    is_paused: bool = False


class PrivacyGrantee(BaseModel):
    user_id: str
    name: str
    role: str
    permissions: List[PermissionResponse]


class PrivacyMatrixResponse(BaseModel):
    grantor_id: str
    grantor_name: str
    modules: List[str]
    grantees: List[PrivacyGrantee]


class PauseAllRequest(BaseModel):
    paused: bool = True
    grantee_id: Optional[str] = None  # None => every other family member


# ─── Messaging ───────────────────────────────────────────────────

class FamilyMessageCreate(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000)


class FamilyMessageResponse(BaseModel):
    id: str
    family_id: str
    sender_id: str
    sender_name: str
    sender_role: str
    message_type: str
    content: Optional[str] = None
    audio_url: Optional[str] = None
    created_at: UtcOut


# ─── Devices & notifications ─────────────────────────────────────

class DeviceRegisterRequest(BaseModel):
    token: str = Field(..., min_length=8, max_length=4096)
    platform: models.DevicePlatform


class NotificationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    family_id: str
    kind: str
    title: str
    body: Optional[str] = None
    severity: str
    is_read: bool
    created_at: UtcOut


# ─── Medication schedule (today) ─────────────────────────────────

class DoseSlotResponse(BaseModel):
    medication_id: str
    medication_name: str
    dosage: str
    time_local: str  # HH:MM in the family timezone
    scheduled_time: UtcOut
    status: str  # TAKEN | MISSED | SKIPPED | SCHEDULED | DUE | UPCOMING
    event_id: Optional[str] = None


# ─── Location & care directory ───────────────────────────────────

class LocationUpdate(BaseModel):
    latitude: float = Field(..., ge=-90, le=90)
    longitude: float = Field(..., ge=-180, le=180)
    accuracy_m: Optional[float] = Field(default=None, ge=0, le=100000)
    parent_id: Optional[str] = None  # only honoured when no authenticated caller (demo mode)


class HomeGeofenceUpdate(BaseModel):
    home_lat: Optional[float] = Field(default=None, ge=-90, le=90)
    home_lng: Optional[float] = Field(default=None, ge=-180, le=180)
    radius_meters: int = Field(default=200, ge=25, le=5000)
    use_current_location: bool = False
    parent_id: Optional[str] = None


class GeofenceInfo(BaseModel):
    configured: bool
    home_lat: Optional[float] = None
    home_lng: Optional[float] = None
    radius_meters: int


class LocationResponse(BaseModel):
    parent_id: Optional[str] = None
    parent_name: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    accuracy_m: Optional[float] = None
    last_updated: Optional[UtcOut] = None
    status: str  # HOME | AWAY | UNKNOWN
    distance_from_home_m: Optional[int] = None
    is_stale: bool = False
    geofence: GeofenceInfo


_PHONE_FIELD = Field(..., min_length=5, max_length=25)


class HospitalCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=150)
    phone: str = _PHONE_FIELD
    emergency_phone: Optional[str] = Field(default=None, min_length=5, max_length=25)
    address: Optional[str] = Field(default=None, max_length=300)
    city: Optional[str] = Field(default=None, max_length=100)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    specialties: List[str] = Field(default_factory=list, max_length=30)
    has_emergency: bool = True

    @field_validator("specialties")
    @classmethod
    def clean_specialties(cls, v: List[str]) -> List[str]:
        return [s.strip() for s in v if s and s.strip()]


class HospitalResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    family_id: str
    name: str
    phone: str
    emergency_phone: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    specialties: List[str] = Field(default_factory=list)
    has_emergency: bool = True
    distance_km: Optional[float] = None


class DoctorCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=150)
    specialty: str = Field(..., min_length=2, max_length=100)
    phone: str = _PHONE_FIELD
    email: Optional[str] = Field(default=None, max_length=200)
    clinic_address: Optional[str] = Field(default=None, max_length=300)
    notes: Optional[str] = Field(default=None, max_length=1000)
    hospital_id: Optional[str] = None


class DoctorResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    family_id: str
    hospital_id: Optional[str] = None
    hospital_name: Optional[str] = None
    name: str
    specialty: str
    phone: str
    email: Optional[str] = None
    clinic_address: Optional[str] = None
    notes: Optional[str] = None
