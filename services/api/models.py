import datetime
import enum
import uuid

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from config import settings
from database import PGVECTOR_ENABLED, Base

if PGVECTOR_ENABLED:
    from pgvector.sqlalchemy import Vector


def generate_uuid():
    return str(uuid.uuid4())


def utcnow():
    return datetime.datetime.utcnow()


# ─── Enums ───────────────────────────────────────────────────────

class UserRole(str, enum.Enum):
    PARENT = "PARENT"
    CHILD = "CHILD"


class MedicationEventStatus(str, enum.Enum):
    SCHEDULED = "SCHEDULED"
    TAKEN = "TAKEN"
    MISSED = "MISSED"
    SKIPPED = "SKIPPED"


class AppointmentStatus(str, enum.Enum):
    UPCOMING = "UPCOMING"
    CONFIRMED = "CONFIRMED"
    IN_PROGRESS = "IN_PROGRESS"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"


class SOSStatus(str, enum.Enum):
    """CREATED (stored as ACTIVE for compatibility) -> ACKNOWLEDGED -> RESPONDER_ASSIGNED -> IN_PROGRESS -> RESOLVED | CANCELLED."""
    ACTIVE = "ACTIVE"
    ACKNOWLEDGED = "ACKNOWLEDGED"
    RESPONDER_ASSIGNED = "RESPONDER_ASSIGNED"
    IN_PROGRESS = "IN_PROGRESS"
    RESOLVED = "RESOLVED"
    CANCELLED = "CANCELLED"
    FALSE_ALARM = "FALSE_ALARM"


SOS_OPEN_STATUSES = (
    SOSStatus.ACTIVE.value,
    SOSStatus.ACKNOWLEDGED.value,
    SOSStatus.RESPONDER_ASSIGNED.value,
    SOSStatus.IN_PROGRESS.value,
)


class SOSCategory(str, enum.Enum):
    MEDICAL = "MEDICAL"
    FALL = "FALL"
    SECURITY = "SECURITY"
    FIRE = "FIRE"
    OTHER = "OTHER"


class TimelineSeverity(str, enum.Enum):
    INFO = "INFO"
    IMPORTANT = "IMPORTANT"
    CRITICAL = "CRITICAL"


class DocumentType(str, enum.Enum):
    PRESCRIPTION = "PRESCRIPTION"
    LAB_REPORT = "LAB_REPORT"
    DISCHARGE_SUMMARY = "DISCHARGE_SUMMARY"
    INSURANCE = "INSURANCE"
    BILL = "BILL"
    OTHER = "OTHER"


class OcrStatus(str, enum.Enum):
    PENDING = "PENDING"
    DONE = "DONE"
    UNAVAILABLE = "UNAVAILABLE"
    FAILED = "FAILED"


class ServiceType(str, enum.Enum):
    ELECTRICITY_BILL = "ELECTRICITY_BILL"
    PLUMBING = "PLUMBING"
    ELECTRICIAN = "ELECTRICIAN"
    APPLIANCE_REPAIR = "APPLIANCE_REPAIR"
    MEDICINE_DELIVERY = "MEDICINE_DELIVERY"
    GROCERY = "GROCERY"
    TRANSPORT = "TRANSPORT"
    OTHER = "OTHER"


class ServiceStatus(str, enum.Enum):
    """PENDING -> ASSIGNED (provider accepted) -> IN_PROGRESS -> COMPLETED (provider reported) -> CONFIRMED (requester verified).

    PAID is used by bill payments; CANCELLED is terminal from any open state.
    """
    PENDING = "PENDING"
    ASSIGNED = "ASSIGNED"
    IN_PROGRESS = "IN_PROGRESS"
    PAID = "PAID"
    COMPLETED = "COMPLETED"
    CONFIRMED = "CONFIRMED"
    CANCELLED = "CANCELLED"


SERVICE_OPEN_STATUSES = (
    ServiceStatus.PENDING.value,
    ServiceStatus.ASSIGNED.value,
    ServiceStatus.IN_PROGRESS.value,
    ServiceStatus.COMPLETED.value,
)


class ContactRelationship(str, enum.Enum):
    NEIGHBOR = "NEIGHBOR"
    LOCAL_DOCTOR = "LOCAL_DOCTOR"
    DRIVER = "DRIVER"
    RELATIVE = "RELATIVE"


class PermissionModule(str, enum.Enum):
    HEALTH = "HEALTH"
    LOCATION = "LOCATION"
    FINANCIAL = "FINANCIAL"
    MEDICATIONS = "MEDICATIONS"
    DOCUMENTS = "DOCUMENTS"


class MessageType(str, enum.Enum):
    TEXT = "TEXT"
    AUDIO = "AUDIO"
    PRESENCE = "PRESENCE"


class DevicePlatform(str, enum.Enum):
    WEB = "WEB"
    ANDROID = "ANDROID"
    IOS = "IOS"


# ─── Identity & family ───────────────────────────────────────────

class User(Base):
    __tablename__ = "users"
    id = Column(String, primary_key=True, default=generate_uuid)
    phone = Column(String, unique=True, index=True, nullable=False)
    name = Column(String, nullable=False)
    role = Column(String, nullable=False)  # PARENT, CHILD
    language_preference = Column(String, default="hi", nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=utcnow)
    families = relationship("FamilyMember", back_populates="user")


class Family(Base):
    __tablename__ = "families"
    id = Column(String, primary_key=True, default=generate_uuid)
    name = Column(String, nullable=False)
    city = Column(String, nullable=True)
    invite_code = Column(String, unique=True, index=True, nullable=False)
    created_by = Column(String, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, default=utcnow)
    members = relationship("FamilyMember", back_populates="family")
    medications = relationship("Medication", back_populates="family")
    appointments = relationship("Appointment", back_populates="family")
    sos_alerts = relationship("SOSAlert", back_populates="family")
    timeline_events = relationship("TimelineEvent", back_populates="family")


class FamilyMember(Base):
    __tablename__ = "family_members"
    __table_args__ = (UniqueConstraint("family_id", "user_id", name="uq_family_member"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False, index=True)
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    joined_at = Column(DateTime, default=utcnow)
    family = relationship("Family", back_populates="members")
    user = relationship("User", back_populates="families")


class OTPCode(Base):
    """Short-lived hashed one-time passcodes (5 minute expiry by default)."""
    __tablename__ = "otp_codes"
    id = Column(String, primary_key=True, default=generate_uuid)
    phone = Column(String, nullable=False, index=True)
    code_hash = Column(String, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    attempts = Column(Integer, default=0, nullable=False)
    consumed = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=utcnow)


class UserDevice(Base):
    __tablename__ = "user_devices"
    id = Column(String, primary_key=True, default=generate_uuid)
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    token = Column(Text, nullable=False, unique=True)
    platform = Column(String, nullable=False)  # WEB, ANDROID, IOS
    created_at = Column(DateTime, default=utcnow)
    last_seen_at = Column(DateTime, default=utcnow)


# ─── Health ──────────────────────────────────────────────────────

class Medication(Base):
    __tablename__ = "medications"
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    dosage = Column(String, nullable=False)
    schedule = Column(String, nullable=False)  # e.g. "Morning, After Breakfast"
    reminder_times = Column(String, nullable=True)  # e.g. "08:00,21:00" (local time)
    is_active = Column(Boolean, default=True)
    stock = Column(Integer, default=30)
    instructions = Column(Text, nullable=True)
    start_date = Column(DateTime, nullable=True)
    end_date = Column(DateTime, nullable=True)
    prescribed_by = Column(String, nullable=True)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)
    source_document_id = Column(String, ForeignKey("documents.id"), nullable=True)
    created_at = Column(DateTime, default=utcnow)
    family = relationship("Family", back_populates="medications")
    events = relationship("MedicationEvent", back_populates="medication")


class MedicationEvent(Base):
    """Tracks each individual dose: SCHEDULED -> TAKEN / MISSED / SKIPPED"""
    __tablename__ = "medication_events"
    __table_args__ = (Index("ix_med_events_family_time", "family_id", "scheduled_time"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    medication_id = Column(String, ForeignKey("medications.id"), nullable=False, index=True)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    scheduled_time = Column(DateTime, nullable=False)
    status = Column(String, default=MedicationEventStatus.SCHEDULED.value)
    actioned_at = Column(DateTime, nullable=True)
    actioned_by = Column(String, ForeignKey("users.id"), nullable=True)
    reminder_sent_at = Column(DateTime, nullable=True)
    child_alerted_at = Column(DateTime, nullable=True)
    medication = relationship("Medication", back_populates="events")


class Appointment(Base):
    __tablename__ = "appointments"
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False, index=True)
    doctor_name = Column(String, nullable=False)
    specialty = Column(String)
    date = Column(DateTime, nullable=False)
    location = Column(String)
    status = Column(String, default=AppointmentStatus.UPCOMING.value)
    notes = Column(Text, nullable=True)
    reminder_sent_at = Column(DateTime, nullable=True)
    transport_required = Column(Boolean, default=False, nullable=False)
    outcome_notes = Column(Text, nullable=True)
    follow_up_of_id = Column(String, ForeignKey("appointments.id"), nullable=True)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)
    created_at = Column(DateTime, default=utcnow)
    family = relationship("Family", back_populates="appointments")


class Document(Base):
    __tablename__ = "documents"
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False, index=True)
    uploaded_by = Column(String, ForeignKey("users.id"), nullable=True)
    title = Column(String, nullable=False)
    doc_type = Column(String, default=DocumentType.PRESCRIPTION.value, nullable=False)
    file_url = Column(String, nullable=False)
    storage_path = Column(String, nullable=False)
    mime_type = Column(String, nullable=False)
    size_bytes = Column(Integer, default=0)
    ocr_status = Column(String, default=OcrStatus.PENDING.value, nullable=False)
    ocr_provider = Column(String, nullable=True)
    ocr_text = Column(Text, nullable=True)
    extracted_entities = Column(JSON, nullable=True)
    uploaded_at = Column(DateTime, default=utcnow)
    chunks = relationship("DocumentChunk", back_populates="document", cascade="all, delete-orphan", passive_deletes=True)


class DocumentChunk(Base):
    """A searchable slice of a document's text with its embedding.

    `embedding` (JSON) is always written so similarity works on SQLite and plain PostgreSQL;
    `embedding_vec` exists only when pgvector is enabled and powers in-database cosine search.
    """
    __tablename__ = "document_chunks"
    __table_args__ = (
        UniqueConstraint("document_id", "chunk_index", name="uq_chunk_position"),
        Index("ix_chunks_family_model", "family_id", "embedding_model"),
    )
    id = Column(String, primary_key=True, default=generate_uuid)
    document_id = Column(String, ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    chunk_index = Column(Integer, nullable=False)
    content = Column(Text, nullable=False)
    embedding = Column(JSON, nullable=True)
    embedding_model = Column(String, nullable=True)
    if PGVECTOR_ENABLED:
        embedding_vec = Column(Vector(settings.embedding_dimensions), nullable=True)
    created_at = Column(DateTime, default=utcnow)
    document = relationship("Document", back_populates="chunks")


class SOSAlert(Base):
    __tablename__ = "sos_alerts"
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False, index=True)
    triggered_by = Column(String, ForeignKey("users.id"), nullable=True)
    status = Column(String, default=SOSStatus.ACTIVE.value, index=True)
    source = Column(String, default="DASHBOARD")
    note = Column(Text, nullable=True)
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    acknowledged_by = Column(String, ForeignKey("users.id"), nullable=True)
    acknowledged_at = Column(DateTime, nullable=True)
    resolved_at = Column(DateTime, nullable=True)
    resolution_notes = Column(Text, nullable=True)
    escalation_level = Column(Integer, default=0, nullable=False)
    whatsapp_sent_at = Column(DateTime, nullable=True)
    ivr_called_at = Column(DateTime, nullable=True)
    category = Column(String, default=SOSCategory.OTHER.value, nullable=False)
    is_drill = Column(Boolean, default=False, nullable=False)
    location_shared = Column(Boolean, default=False, nullable=False)
    responder_contact_id = Column(String, ForeignKey("trusted_contacts.id"), nullable=True)
    responder_user_id = Column(String, ForeignKey("users.id"), nullable=True)
    responder_name = Column(String, nullable=True)
    responder_phone = Column(String, nullable=True)
    responder_assigned_at = Column(DateTime, nullable=True)
    in_progress_at = Column(DateTime, nullable=True)
    cancelled_at = Column(DateTime, nullable=True)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)
    created_at = Column(DateTime, default=utcnow)
    family = relationship("Family", back_populates="sos_alerts")
    updates = relationship("SOSUpdate", order_by="SOSUpdate.created_at", cascade="all, delete-orphan")


class SOSUpdate(Base):
    """Append-only incident log: every state change, note and delivery result for an SOS."""
    __tablename__ = "sos_updates"
    __table_args__ = (Index("ix_sos_updates_alert_created", "alert_id", "created_at"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    alert_id = Column(String, ForeignKey("sos_alerts.id", ondelete="CASCADE"), nullable=False)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    actor_id = Column(String, ForeignKey("users.id"), nullable=True)
    status = Column(String, nullable=True)
    kind = Column(String, nullable=False)  # STATUS | NOTE | DELIVERY | ESCALATION
    message = Column(Text, nullable=False)
    created_at = Column(DateTime, default=utcnow)


class TimelineEvent(Base):
    __tablename__ = "timeline_events"
    __table_args__ = (Index("ix_timeline_family_ts", "family_id", "timestamp"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    event_type = Column(String, nullable=False)
    title = Column(String, nullable=False)
    description = Column(String)
    severity = Column(String, default=TimelineSeverity.INFO.value)
    actor_id = Column(String, ForeignKey("users.id"), nullable=True)
    timestamp = Column(DateTime, default=utcnow)
    family = relationship("Family", back_populates="timeline_events")


# ─── Advanced modules ────────────────────────────────────────────

class ServiceRequest(Base):
    __tablename__ = "service_requests"
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False, index=True)
    requested_by = Column(String, ForeignKey("users.id"), nullable=True)
    service_type = Column(String, nullable=False)
    title = Column(String, nullable=True)
    description = Column(Text, nullable=True)
    provider_name = Column(String, nullable=True)
    cost = Column(Float, default=0.0)
    due_date = Column(DateTime, nullable=True)
    status = Column(String, default=ServiceStatus.PENDING.value, nullable=False)
    payment_reference = Column(String, nullable=True)
    paid_at = Column(DateTime, nullable=True)
    address = Column(String, nullable=True)
    preferred_time = Column(String, nullable=True)
    provider_id = Column(String, ForeignKey("service_providers.id"), nullable=True)
    provider_phone = Column(String, nullable=True)
    assigned_at = Column(DateTime, nullable=True)
    started_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    confirmed_at = Column(DateTime, nullable=True)
    confirmed_by = Column(String, ForeignKey("users.id"), nullable=True)
    cancelled_at = Column(DateTime, nullable=True)
    status_note = Column(Text, nullable=True)
    history = Column(JSON, nullable=True)  # [{status, at, by, note}]
    # A parent's "Pay this bill for me" request to the family
    payment_requested_at = Column(DateTime, nullable=True)
    payment_requested_by = Column(String, ForeignKey("users.id"), nullable=True)
    # Pharmacy refill orders: the exact medicines and the prescription they were ordered from
    document_id = Column(String, ForeignKey("documents.id"), nullable=True)
    order_items = Column(JSON, nullable=True)  # [{medication_id, name, dosage, quantity}]
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)


class ServiceProvider(Base):
    """A family's own list of local helpers. Verification is a family member's explicit attestation."""
    __tablename__ = "service_providers"
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    phone = Column(String, nullable=False)
    categories = Column(JSON, nullable=False, default=list)
    area = Column(String, nullable=True)
    notes = Column(Text, nullable=True)
    is_verified = Column(Boolean, default=False, nullable=False)
    verified_by = Column(String, ForeignKey("users.id"), nullable=True)
    verified_at = Column(DateTime, nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=utcnow)


class AIPendingAction(Base):
    """A consequential assistant action proposed by DOR that waits for the user's explicit confirmation."""
    __tablename__ = "ai_pending_actions"
    __table_args__ = (Index("ix_ai_pending_family_user", "family_id", "user_id", "status"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    user_id = Column(String, ForeignKey("users.id"), nullable=True)
    tool = Column(String, nullable=False)
    arguments = Column(JSON, nullable=False, default=dict)
    summary = Column(String, nullable=False)
    status = Column(String, default="PENDING", nullable=False)  # PENDING | CONFIRMED | CANCELLED | EXPIRED | FAILED
    result = Column(JSON, nullable=True)
    expires_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, default=utcnow)
    resolved_at = Column(DateTime, nullable=True)


class TrustedContact(Base):
    __tablename__ = "trusted_contacts"
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    relationship_type = Column("relationship", String, nullable=False)
    phone = Column(String, nullable=False)
    can_receive_sos = Column(Boolean, default=False, nullable=False)
    address = Column(String, nullable=True)
    created_at = Column(DateTime, default=utcnow)


class PermissionMatrix(Base):
    """Parent-controlled consent: what a grantee may see about the grantor."""
    __tablename__ = "permissions"
    __table_args__ = (
        UniqueConstraint("grantor_id", "grantee_id", "module", name="uq_permission"),
    )
    id = Column(String, primary_key=True, default=generate_uuid)
    grantor_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    grantee_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    module = Column(String, nullable=False)
    can_view = Column(Boolean, default=True, nullable=False)
    can_edit = Column(Boolean, default=True, nullable=False)
    is_paused = Column(Boolean, default=False, nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)


class FamilyMessage(Base):
    __tablename__ = "family_messages"
    __table_args__ = (Index("ix_messages_family_created", "family_id", "created_at"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    sender_id = Column(String, ForeignKey("users.id"), nullable=False)
    message_type = Column(String, default=MessageType.TEXT.value, nullable=False)
    content = Column(Text, nullable=True)
    audio_url = Column(String, nullable=True)
    audio_path = Column(String, nullable=True)
    audio_mime = Column(String, nullable=True)
    client_id = Column(String, nullable=True, index=True)
    created_at = Column(DateTime, default=utcnow)
    sender = relationship("User")


class Notification(Base):
    """In-app inbox: proactive alerts that genuinely need a person's attention."""
    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_user_created", "user_id", "created_at"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    user_id = Column(String, ForeignKey("users.id"), nullable=False)
    kind = Column(String, nullable=False)  # MEDICATION_REMINDER, MISSED_DOSE, SOS, APPOINTMENT, MESSAGE, BRIEFING
    title = Column(String, nullable=False)
    body = Column(Text, nullable=True)
    severity = Column(String, default="INFO")
    is_read = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=utcnow)


class AIConversationTurn(Base):
    """Multi-turn memory for the family AI companion, keyed by session."""
    __tablename__ = "ai_conversation_turns"
    __table_args__ = (Index("ix_ai_turns_session", "family_id", "session_id", "created_at"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    session_id = Column(String, nullable=False)
    role = Column(String, nullable=False)  # user | assistant
    content = Column(Text, nullable=False)
    created_at = Column(DateTime, default=utcnow)


class DailyBriefing(Base):
    __tablename__ = "daily_briefings"
    __table_args__ = (UniqueConstraint("family_id", "briefing_date", name="uq_briefing_day"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False, index=True)
    briefing_date = Column(String, nullable=False)  # local date for which this briefing is generated, YYYY-MM-DD
    adherence_pct = Column(Float, nullable=True)
    summary = Column(Text, nullable=False)
    payload = Column(JSON, nullable=True)
    created_at = Column(DateTime, default=utcnow)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, nullable=True, index=True)
    actor_id = Column(String, nullable=True)
    target_user_id = Column(String, nullable=True)
    action = Column(String, nullable=False)
    detail = Column(String, nullable=True)
    ip_address = Column(String, nullable=True)
    timestamp = Column(DateTime, default=utcnow)


# ─── Live location & care directory ──────────────────────────────

class ParentProfile(Base):
    """A parent's latest GPS fix plus the home geofence used to derive Home / Away."""
    __tablename__ = "parent_profiles"
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False, index=True)
    user_id = Column(String, ForeignKey("users.id"), nullable=False, unique=True)
    current_lat = Column(Float, nullable=True)
    current_lng = Column(Float, nullable=True)
    accuracy_m = Column(Float, nullable=True)
    last_location_updated = Column(DateTime, nullable=True)
    home_lat = Column(Float, nullable=True)
    home_lng = Column(Float, nullable=True)
    radius_meters = Column(Integer, default=200, nullable=False)
    last_geofence_state = Column(String, nullable=True)  # HOME | AWAY, drives arrive/leave timeline events
    # The parent's own choice to let their phone report location. None = never chosen (the first report
    # from their device, after the OS permission prompt, turns it on); False = turned off, reports refused.
    share_location = Column(Boolean, nullable=True)
    # Soft "active today" signal: any interaction by the parent, no tracking needed
    last_active_at = Column(DateTime, nullable=True)
    last_activity = Column(String, nullable=True)
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)
    user = relationship("User")


class Hospital(Base):
    __tablename__ = "hospitals"
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    phone = Column(String, nullable=False)
    emergency_phone = Column(String, nullable=True)
    address = Column(String, nullable=True)
    city = Column(String, nullable=True)
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    specialties = Column(JSON, nullable=False, default=list)
    has_emergency = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=utcnow)
    doctors = relationship("Doctor", back_populates="hospital")


class Doctor(Base):
    __tablename__ = "doctors"
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False, index=True)
    hospital_id = Column(String, ForeignKey("hospitals.id"), nullable=True, index=True)
    name = Column(String, nullable=False)
    specialty = Column(String, nullable=False)
    phone = Column(String, nullable=False)
    email = Column(String, nullable=True)
    clinic_address = Column(String, nullable=True)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utcnow)
    hospital = relationship("Hospital", back_populates="doctors")


# ─── Family Voice Alarm ──────────────────────────────────────────

class VoiceProfileStatus(str, enum.Enum):
    ACTIVE = "ACTIVE"
    REVOKED = "REVOKED"


class VoiceClipKind(str, enum.Enum):
    PHRASE = "PHRASE"        # a reusable reminder phrase recorded by the voice owner
    SAMPLE = "SAMPLE"        # free speech used only for consented custom voice synthesis
    GENERATED = "GENERATED"  # audio produced by a consented synthesis provider for a specific reminder


class ReminderCategory(str, enum.Enum):
    MEDICATION = "MEDICATION"
    APPOINTMENT = "APPOINTMENT"
    FAMILY_REMINDER = "FAMILY_REMINDER"
    CHECK_IN = "CHECK_IN"


class VoiceProfile(Base):
    """One family member's own voice, contributed with explicit consent for a parent's reminders.

    Only the voice owner can record or upload audio for their profile, and only the owner can enable
    custom voice synthesis. Revoking consent deletes every recording and generated asset.
    """
    __tablename__ = "voice_profiles"
    __table_args__ = (Index("ix_voice_profiles_family", "family_id", "status"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    owner_user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    display_name = Column(String, nullable=False)          # how the parent sees it, e.g. "Anika (daughter)"
    relationship_label = Column(String, nullable=True)     # e.g. "Daughter"
    address_term = Column(String, nullable=True)           # how this person addresses the parent, e.g. "Maa"
    status = Column(String, default=VoiceProfileStatus.ACTIVE.value, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)  # parents can switch a voice off without deleting it
    consent_statement = Column(Text, nullable=False)
    consent_version = Column(String, nullable=False)
    consent_given_at = Column(DateTime, nullable=False)
    consent_ip = Column(String, nullable=True)
    consent_revoked_at = Column(DateTime, nullable=True)
    synthesis_consent_at = Column(DateTime, nullable=True)
    synthesis_provider = Column(String, nullable=True)
    synthesis_voice_id = Column(String, nullable=True)
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)
    clips = relationship("VoiceClip", back_populates="profile", cascade="all, delete-orphan", passive_deletes=True)


class VoiceClip(Base):
    """An encrypted audio file belonging to a voice profile."""
    __tablename__ = "voice_clips"
    id = Column(String, primary_key=True, default=generate_uuid)
    profile_id = Column(String, ForeignKey("voice_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    kind = Column(String, nullable=False)
    phrase_key = Column(String, nullable=True)      # ReminderCategory value for PHRASE clips
    transcript = Column(Text, nullable=True)        # what the owner said (shown to the parent)
    cache_key = Column(String, nullable=True, index=True)  # GENERATED clips: hash of the rendered reminder text
    storage_path = Column(String, nullable=False)
    mime_type = Column(String, nullable=False)
    size_bytes = Column(Integer, default=0, nullable=False)
    sha256 = Column(String, nullable=False)
    created_at = Column(DateTime, default=utcnow)
    profile = relationship("VoiceProfile", back_populates="clips")


class VoiceAlarmSettings(Base):
    """A parent's Family Voice Alarm preferences (one row per parent)."""
    __tablename__ = "voice_alarm_settings"
    __table_args__ = (UniqueConstraint("family_id", "user_id", name="uq_voice_settings_user"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    user_id = Column(String, ForeignKey("users.id"), nullable=False)
    enabled = Column(Boolean, default=True, nullable=False)
    default_profile_id = Column(String, ForeignKey("voice_profiles.id", ondelete="SET NULL"), nullable=True)
    category_profiles = Column(JSON, nullable=False, default=dict)   # {category: profile_id | None}
    category_enabled = Column(JSON, nullable=False, default=dict)    # {category: bool}
    alarm_tone = Column(String, default="CHIME", nullable=False)     # CHIME | BELL | SOFT
    vibrate = Column(Boolean, default=True, nullable=False)
    snooze_minutes = Column(Integer, default=10, nullable=False)
    repeat_count = Column(Integer, default=2, nullable=False)
    repeat_interval_minutes = Column(Integer, default=5, nullable=False)
    escalate_to_family = Column(Boolean, default=True, nullable=False)
    quiet_hours_enabled = Column(Boolean, default=False, nullable=False)
    quiet_start = Column(String, default="22:00", nullable=False)
    quiet_end = Column(String, default="07:00", nullable=False)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)


class VoiceAlarmEvent(Base):
    """What happened when a reminder fired on the parent's device (idempotent by client_id)."""
    __tablename__ = "voice_alarm_events"
    __table_args__ = (
        UniqueConstraint("user_id", "client_id", name="uq_voice_alarm_event_client"),
        Index("ix_voice_alarm_events_family_created", "family_id", "created_at"),
    )
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    user_id = Column(String, ForeignKey("users.id"), nullable=False)
    reminder_key = Column(String, nullable=False)
    category = Column(String, nullable=False)
    action = Column(String, nullable=False)  # FIRED | SNOOZED | DISMISSED | COMPLETED | ESCALATED | FALLBACK_USED
    profile_id = Column(String, nullable=True)
    detail = Column(String, nullable=True)
    client_id = Column(String, nullable=False)
    occurred_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, default=utcnow)


class FamilyReminder(Base):
    """An important everyday reminder a family member sets for a parent (one-off or repeating)."""
    __tablename__ = "family_reminders"
    __table_args__ = (Index("ix_family_reminders_family_due", "family_id", "due_at"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    created_by = Column(String, ForeignKey("users.id"), nullable=True)
    title = Column(String, nullable=False)
    note = Column(Text, nullable=True)
    category = Column(String, default=ReminderCategory.FAMILY_REMINDER.value, nullable=False)
    due_at = Column(DateTime, nullable=False)
    repeat = Column(String, default="NONE", nullable=False)  # NONE | DAILY | WEEKLY
    is_active = Column(Boolean, default=True, nullable=False)
    completed_at = Column(DateTime, nullable=True)
    completed_by = Column(String, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, default=utcnow)


# ─── Vitals ──────────────────────────────────────────────────────

class VitalKind(str, enum.Enum):
    BLOOD_PRESSURE = "BLOOD_PRESSURE"
    BLOOD_SUGAR = "BLOOD_SUGAR"
    WEIGHT = "WEIGHT"


class VitalReading(Base):
    """A simple at-home reading (BP, sugar, weight) logged by the parent or a family member."""
    __tablename__ = "vital_readings"
    __table_args__ = (Index("ix_vitals_family_kind_time", "family_id", "kind", "measured_at"),)
    id = Column(String, primary_key=True, default=generate_uuid)
    family_id = Column(String, ForeignKey("families.id"), nullable=False)
    kind = Column(String, nullable=False)
    systolic = Column(Integer, nullable=True)
    diastolic = Column(Integer, nullable=True)
    pulse = Column(Integer, nullable=True)
    value = Column(Float, nullable=True)  # sugar mg/dL or weight kg
    context = Column(String, nullable=True)  # sugar: FASTING | AFTER_MEAL | RANDOM
    note = Column(String, nullable=True)
    measured_at = Column(DateTime, nullable=False)
    recorded_by = Column(String, ForeignKey("users.id"), nullable=True)
    client_id = Column(String, nullable=True, unique=True)
    created_at = Column(DateTime, default=utcnow)
