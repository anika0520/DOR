import re
from datetime import datetime, timezone
from typing import Annotated, Any, Dict, List, Optional

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, PlainSerializer, field_validator, model_validator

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
    reminder_times: Optional[str] = Field(default=None, max_length=100, pattern=r"^\s*([01]?\d|2[0-3]):[0-5]\d(\s*,\s*([01]?\d|2[0-3]):[0-5]\d)*\s*$")
    stock: int = Field(default=30, ge=0, le=10000)
    instructions: Optional[str] = Field(default=None, max_length=300)
    prescribed_by: Optional[str] = Field(default=None, max_length=100)


class MedicationUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    dosage: Optional[str] = Field(default=None, min_length=1, max_length=50)
    schedule: Optional[str] = Field(default=None, min_length=2, max_length=100)
    reminder_times: Optional[str] = Field(default=None, max_length=100, pattern=r"^\s*([01]?\d|2[0-3]):[0-5]\d(\s*,\s*([01]?\d|2[0-3]):[0-5]\d)*\s*$")
    stock: Optional[int] = Field(default=None, ge=0, le=10000)
    instructions: Optional[str] = Field(default=None, max_length=300)
    prescribed_by: Optional[str] = Field(default=None, max_length=100)
    is_active: Optional[bool] = None


class AdherenceDay(BaseModel):
    date: str
    taken: int
    missed: int
    skipped: int
    total: int
    adherence_pct: Optional[float] = None


class AdherenceResponse(BaseModel):
    days: List[AdherenceDay]
    overall_pct: Optional[float] = None
    taken: int
    missed: int
    skipped: int
    streak_days: int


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
    instructions: Optional[str] = None
    prescribed_by: Optional[str] = None
    created_at: Optional[UtcOut] = None
    updated_at: Optional[UtcOut] = None


class MedicationEventAction(BaseModel):
    action: str = Field(..., pattern="^(TAKEN|SKIPPED|MISSED)$")
    notes: Optional[str] = Field(default=None, max_length=500)
    slot_time: Optional[UtcIn] = None  # the scheduled dose being answered (from /medications/schedule)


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
    transport_required: bool = False


class AppointmentUpdateRequest(BaseModel):
    doctor_name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    specialty: Optional[str] = Field(default=None, max_length=100)
    date: Optional[UtcIn] = None
    location: Optional[str] = Field(default=None, max_length=200)
    notes: Optional[str] = Field(default=None, max_length=1000)
    transport_required: Optional[bool] = None


class FollowUpRequest(BaseModel):
    date: UtcIn
    notes: Optional[str] = Field(default=None, max_length=1000)
    transport_required: bool = False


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
    transport_required: bool = False
    outcome_notes: Optional[str] = None
    follow_up_of_id: Optional[str] = None
    created_at: Optional[UtcOut] = None


class UpdateAppointmentStatus(BaseModel):
    status: str = Field(..., pattern="^(UPCOMING|CONFIRMED|IN_PROGRESS|COMPLETED|CANCELLED)$")
    outcome_notes: Optional[str] = Field(default=None, max_length=1000)


# ─── SOS ─────────────────────────────────────────────────────────

class SOSAlertRequest(BaseModel):
    user_id: Optional[str] = None
    note: Optional[str] = Field(default=None, max_length=500)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    source: Optional[str] = Field(default=None, max_length=20)
    category: models.SOSCategory = models.SOSCategory.OTHER
    is_drill: bool = False
    share_location: bool = True


class SOSUpdateResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    kind: str
    status: Optional[str] = None
    message: str
    actor_id: Optional[str] = None
    actor_name: Optional[str] = None
    created_at: UtcOut


class SOSAlertResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    family_id: str
    triggered_by: Optional[str] = None
    triggered_by_name: Optional[str] = None
    status: str
    status_label: Optional[str] = None
    source: Optional[str] = None
    note: Optional[str] = None
    category: str = "OTHER"
    is_drill: bool = False
    location_shared: bool = False
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    acknowledged_by: Optional[str] = None
    acknowledged_at: Optional[UtcOut] = None
    responder_name: Optional[str] = None
    responder_phone: Optional[str] = None
    responder_contact_id: Optional[str] = None
    responder_user_id: Optional[str] = None
    responder_assigned_at: Optional[UtcOut] = None
    in_progress_at: Optional[UtcOut] = None
    resolved_at: Optional[UtcOut] = None
    cancelled_at: Optional[UtcOut] = None
    resolution_notes: Optional[str] = None
    escalation_level: int = 0
    created_at: UtcOut
    updates: List[SOSUpdateResponse] = []


class SOSResolveRequest(BaseModel):
    resolution_notes: Optional[str] = Field(default=None, max_length=500)


class SOSAssignRequest(BaseModel):
    contact_id: Optional[str] = None
    user_id: Optional[str] = None
    note: Optional[str] = Field(default=None, max_length=500)


class SOSNoteRequest(BaseModel):
    note: str = Field(..., min_length=1, max_length=500)


class SOSStartRequest(BaseModel):
    note: Optional[str] = Field(default=None, max_length=500)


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

class PulseStoryItem(BaseModel):
    kind: str  # SOS | CHECK_IN | MEDICATION | APPOINTMENT | HOME | REFILL | MESSAGE | ALL_CLEAR
    tone: str  # good | neutral | attention | critical
    text: str
    ref_id: Optional[str] = None


class PulseResponse(BaseModel):
    greeting: Optional[str] = None
    story: List[PulseStoryItem] = []
    all_clear: bool = False
    parent_name: Optional[str] = None
    last_check_in: Optional[Dict[str, Any]] = None
    doses_today: Optional[Dict[str, Any]] = None
    open_requests: int = 0
    active_sos: List[Dict[str, Any]] = []
    health: str
    medication: str
    medication_detail: str
    appointments: str
    appointment_detail: str
    home: str
    home_detail: Optional[str] = None
    active_alerts: int
    needs_attention: Optional[Dict[str, Any]] = None
    activity: Optional[Dict[str, Any]] = None
    vitals_alerts: List[Dict[str, Any]] = []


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


class AIPendingActionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    tool: str
    summary: str
    status: str
    expires_at: UtcOut


class AISource(BaseModel):
    document_id: str
    title: str
    doc_type: Optional[str] = None
    snippet: str


class AIChatResponse(BaseModel):
    response: str
    actions_taken: List[str] = []
    pending_actions: List[AIPendingActionResponse] = []
    sources: List[AISource] = []
    context_used: Optional[Dict[str, Any]] = None
    session_id: Optional[str] = None
    provider: Optional[str] = None


class AIActionResult(BaseModel):
    status: str
    message: str
    actions_taken: List[str] = []
    result: Optional[Dict[str, Any]] = None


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
    address: Optional[str] = Field(default=None, max_length=300)
    preferred_time: Optional[str] = Field(default=None, max_length=100)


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
    address: Optional[str] = None
    preferred_time: Optional[str] = None
    provider_id: Optional[str] = None
    provider_phone: Optional[str] = None
    provider_verified: Optional[bool] = None
    assigned_at: Optional[UtcOut] = None
    started_at: Optional[UtcOut] = None
    completed_at: Optional[UtcOut] = None
    confirmed_at: Optional[UtcOut] = None
    cancelled_at: Optional[UtcOut] = None
    status_note: Optional[str] = None
    history: Optional[List[Dict[str, Any]]] = None
    payment_requested_at: Optional[UtcOut] = None
    payment_requested_by: Optional[str] = None
    document_id: Optional[str] = None
    order_items: Optional[List[Dict[str, Any]]] = None
    created_at: UtcOut
    updated_at: Optional[UtcOut] = None


class ServiceTransitionRequest(BaseModel):
    note: Optional[str] = Field(default=None, max_length=500)


class ServiceAssignRequest(BaseModel):
    provider_id: str
    note: Optional[str] = Field(default=None, max_length=500)


class ServiceProviderCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    phone: str = Field(..., min_length=10, max_length=20)
    categories: List[models.ServiceType] = Field(..., min_length=1, max_length=10)
    area: Optional[str] = Field(default=None, max_length=150)
    notes: Optional[str] = Field(default=None, max_length=500)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        return normalize_phone(v)


class ServiceProviderUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    phone: Optional[str] = Field(default=None, min_length=10, max_length=20)
    categories: Optional[List[models.ServiceType]] = Field(default=None, min_length=1, max_length=10)
    area: Optional[str] = Field(default=None, max_length=150)
    notes: Optional[str] = Field(default=None, max_length=500)
    is_verified: Optional[bool] = None
    is_active: Optional[bool] = None

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: Optional[str]) -> Optional[str]:
        return normalize_phone(v) if v else v


class ServiceProviderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    family_id: str
    name: str
    phone: str
    categories: List[str]
    area: Optional[str] = None
    notes: Optional[str] = None
    is_verified: bool
    verified_by: Optional[str] = None
    verified_at: Optional[UtcOut] = None
    is_active: bool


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
    client_id: Optional[str] = Field(default=None, max_length=64)  # idempotency key for offline retries


class PresenceCreate(BaseModel):
    content: str = Field(..., min_length=1, max_length=200)
    client_id: Optional[str] = Field(default=None, max_length=64)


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
    status: str  # TAKEN | MISSED | SKIPPED | DUE | UPCOMING
    event_id: Optional[str] = None
    actioned_at: Optional[UtcOut] = None
    instructions: Optional[str] = None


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
    sharing_enabled: bool = False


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


# ─── Family Voice Alarm ──────────────────────────────────────────

_HHMM = r"^([01]\d|2[0-3]):[0-5]\d$"
REMINDER_CATEGORIES = [c.value for c in models.ReminderCategory]


class VoiceConsent(BaseModel):
    agreed: bool
    statement_version: str = Field(..., min_length=1, max_length=20)


class VoiceProfileCreate(BaseModel):
    display_name: str = Field(..., min_length=2, max_length=60)
    relationship_label: Optional[str] = Field(default=None, max_length=40)
    address_term: Optional[str] = Field(default=None, max_length=30)
    consent: VoiceConsent


class VoiceProfileUpdate(BaseModel):
    display_name: Optional[str] = Field(default=None, min_length=2, max_length=60)
    relationship_label: Optional[str] = Field(default=None, max_length=40)
    address_term: Optional[str] = Field(default=None, max_length=30)
    is_active: Optional[bool] = None


class VoiceClipResponse(BaseModel):
    id: str
    kind: str
    phrase_key: Optional[str] = None
    transcript: Optional[str] = None
    mime_type: str
    size_bytes: int
    sha256: str
    audio_url: Optional[str] = None  # only present when the caller may listen
    created_at: UtcOut


class VoiceProfileResponse(BaseModel):
    id: str
    owner_user_id: str
    owner_name: str
    display_name: str
    relationship_label: Optional[str] = None
    address_term: Optional[str] = None
    status: str
    is_active: bool
    is_mine: bool
    can_listen: bool
    consent_given_at: UtcOut
    consent_version: str
    consent_revoked_at: Optional[UtcOut] = None
    synthesis_enabled: bool
    phrase_categories: List[str]
    clips: List[VoiceClipResponse]
    created_at: UtcOut


class VoiceSynthesisRequest(BaseModel):
    consent: bool


class VoiceAlarmSettingsBody(BaseModel):
    enabled: bool = True
    default_profile_id: Optional[str] = None
    category_profiles: Dict[str, Optional[str]] = Field(default_factory=dict)
    category_enabled: Dict[str, bool] = Field(default_factory=dict)
    alarm_tone: str = Field(default="CHIME", pattern=r"^(CHIME|BELL|SOFT)$")
    vibrate: bool = True
    snooze_minutes: int = Field(default=10, ge=5, le=30)
    repeat_count: int = Field(default=2, ge=0, le=5)
    repeat_interval_minutes: int = Field(default=5, ge=1, le=30)
    escalate_to_family: bool = True
    quiet_hours_enabled: bool = False
    quiet_start: str = Field(default="22:00", pattern=_HHMM)
    quiet_end: str = Field(default="07:00", pattern=_HHMM)

    @field_validator("category_profiles", "category_enabled")
    @classmethod
    def _known_categories(cls, value: Dict) -> Dict:
        unknown = [k for k in value if k not in REMINDER_CATEGORIES]
        if unknown:
            raise ValueError(f"Unknown reminder category: {', '.join(unknown)}")
        return value


class VoiceAlarmSettingsResponse(VoiceAlarmSettingsBody):
    user_id: str
    updated_at: Optional[UtcOut] = None


class VoiceAlarmEventCreate(BaseModel):
    reminder_key: str = Field(..., min_length=3, max_length=200)
    category: str = Field(..., pattern=r"^(MEDICATION|APPOINTMENT|FAMILY_REMINDER|CHECK_IN)$")
    action: str = Field(..., pattern=r"^(FIRED|SNOOZED|DISMISSED|COMPLETED|ESCALATED|FALLBACK_USED)$")
    profile_id: Optional[str] = Field(default=None, max_length=64)
    detail: Optional[str] = Field(default=None, max_length=300)
    client_id: str = Field(..., min_length=6, max_length=64)
    occurred_at: Optional[UtcIn] = None


class VoiceAlarmEventResponse(BaseModel):
    id: str
    reminder_key: str
    category: str
    action: str
    profile_id: Optional[str] = None
    detail: Optional[str] = None
    occurred_at: UtcOut
    user_name: Optional[str] = None


class FamilyReminderCreate(BaseModel):
    title: str = Field(..., min_length=2, max_length=120)
    note: Optional[str] = Field(default=None, max_length=500)
    due_at: UtcIn
    repeat: str = Field(default="NONE", pattern=r"^(NONE|DAILY|WEEKLY)$")


class FamilyReminderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    note: Optional[str] = None
    category: str
    due_at: UtcOut
    repeat: str
    is_active: bool
    completed_at: Optional[UtcOut] = None
    created_by: Optional[str] = None
    created_at: UtcOut


# ─── Vitals, activity & location sharing ─────────────────────────

class VitalCreate(BaseModel):
    kind: str = Field(..., pattern=r"^(BLOOD_PRESSURE|BLOOD_SUGAR|WEIGHT)$")
    systolic: Optional[int] = Field(default=None, ge=60, le=260)
    diastolic: Optional[int] = Field(default=None, ge=30, le=160)
    pulse: Optional[int] = Field(default=None, ge=30, le=220)
    value: Optional[float] = Field(default=None, gt=0, le=700)
    context: Optional[str] = Field(default=None, pattern=r"^(FASTING|AFTER_MEAL|RANDOM)$")
    note: Optional[str] = Field(default=None, max_length=200)
    measured_at: Optional[UtcIn] = None
    client_id: Optional[str] = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def _shape(self):
        if self.kind == "BLOOD_PRESSURE":
            if not (self.systolic and self.diastolic):
                raise ValueError("Blood pressure needs both numbers, e.g. 130/85")
            if self.diastolic >= self.systolic:
                raise ValueError("The first BP number should be higher than the second")
        elif self.value is None:
            raise ValueError("Enter the reading")
        elif self.kind == "WEIGHT" and not (20 <= self.value <= 250):
            raise ValueError("Weight should be in kg, between 20 and 250")
        elif self.kind == "BLOOD_SUGAR" and not (20 <= self.value <= 600):
            raise ValueError("Sugar should be in mg/dL, between 20 and 600")
        return self


class VitalResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    kind: str
    systolic: Optional[int] = None
    diastolic: Optional[int] = None
    pulse: Optional[int] = None
    value: Optional[float] = None
    context: Optional[str] = None
    note: Optional[str] = None
    measured_at: UtcOut
    recorded_by: Optional[str] = None
    flag: Optional[str] = None
    label: str = ""


class LocationSharingUpdate(BaseModel):
    enabled: bool


class DocumentAskRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=300)


class MedicationDiffApply(BaseModel):
    start: List[str] = Field(default_factory=list)      # names from the prescription to start tracking
    stop: List[str] = Field(default_factory=list)       # active medication ids to pause
    update: List[str] = Field(default_factory=list)     # active medication ids whose dose/timing should follow the prescription


class RefillOrderCreate(BaseModel):
    medication_ids: List[str] = Field(..., min_length=1, max_length=20)
    quantities: Dict[str, int] = Field(default_factory=dict)
    document_id: Optional[str] = None
    note: Optional[str] = Field(default=None, max_length=300)
    address: Optional[str] = Field(default=None, max_length=300)


class PaymentRequestCreate(BaseModel):
    title: str = Field(..., min_length=2, max_length=120)
    amount: float = Field(..., gt=0, le=500000)
    note: Optional[str] = Field(default=None, max_length=300)
    service_type: str = Field(default="ELECTRICITY_BILL", pattern=r"^(ELECTRICITY_BILL|PLUMBING|ELECTRICIAN|APPLIANCE_REPAIR|MEDICINE_DELIVERY|GROCERY|TRANSPORT|OTHER)$")


class PaymentAsk(BaseModel):
    note: Optional[str] = Field(default=None, max_length=300)
