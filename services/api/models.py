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
    ACTIVE = "ACTIVE"
    ACKNOWLEDGED = "ACKNOWLEDGED"
    RESOLVED = "RESOLVED"
    FALSE_ALARM = "FALSE_ALARM"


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
    MEDICINE_DELIVERY = "MEDICINE_DELIVERY"
    GROCERY = "GROCERY"
    TRANSPORT = "TRANSPORT"
    OTHER = "OTHER"


class ServiceStatus(str, enum.Enum):
    PENDING = "PENDING"
    IN_PROGRESS = "IN_PROGRESS"
    PAID = "PAID"
    COMPLETED = "COMPLETED"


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
    created_at = Column(DateTime, default=utcnow)
    family = relationship("Family", back_populates="sos_alerts")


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
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)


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
