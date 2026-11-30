/**
 * Shared DOR domain types. These mirror the FastAPI response schemas in services/api/schemas.py.
 * All timestamps are ISO-8601 strings in UTC (suffix "Z").
 */

export type UserRole = "PARENT" | "CHILD";
export type Severity = "INFO" | "IMPORTANT" | "CRITICAL";

export interface User {
  id: string;
  name: string;
  phone: string;
  role: UserRole;
  language_preference: string;
}

/** Session payload returned by POST /auth/verify (persisted on-device). */
export interface AuthSession {
  access_token: string;
  token_type: "bearer";
  user_id: string;
  role: UserRole;
  name: string;
  family_id: string | null;
}

export interface LoginResponse {
  message: string;
  expires_in: number;
  is_demo: boolean;
  /** Only present when the API runs in demo mode. */
  otp?: string | null;
}

export interface Family {
  id: string;
  name: string;
  city?: string | null;
  invite_code: string;
  created_at?: string | null;
}

export interface FamilyMember {
  user_id: string;
  name: string;
  phone: string;
  role: UserRole;
}

export interface Medication {
  id: string;
  family_id?: string | null;
  name: string;
  dosage: string;
  schedule: string;
  reminder_times?: string | null;
  is_active: boolean;
  stock: number;
  created_at?: string | null;
}

export type DoseStatus = "TAKEN" | "MISSED" | "SKIPPED" | "SCHEDULED" | "DUE" | "UPCOMING";

export interface MedicationEvent {
  id: string;
  medication_id: string;
  family_id: string;
  scheduled_time: string;
  status: DoseStatus;
  actioned_at?: string | null;
  actioned_by?: string | null;
}

export interface DoseSlot {
  medication_id: string;
  medication_name: string;
  dosage: string;
  time_local: string;
  scheduled_time: string;
  status: DoseStatus;
  event_id?: string | null;
}

export type AppointmentStatus = "UPCOMING" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";

export interface Appointment {
  id: string;
  family_id?: string | null;
  doctor_name: string;
  specialty?: string | null;
  date: string;
  location?: string | null;
  status: AppointmentStatus;
  notes?: string | null;
  created_at?: string | null;
}

export type SOSStatus = "ACTIVE" | "ACKNOWLEDGED" | "RESOLVED" | "FALSE_ALARM";

export interface SOSAlert {
  id: string;
  family_id: string;
  triggered_by?: string | null;
  status: SOSStatus;
  source?: string | null;
  note?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  acknowledged_by?: string | null;
  acknowledged_at?: string | null;
  resolved_at?: string | null;
  resolution_notes?: string | null;
  /** 0 = none, 1 = push/SMS/WhatsApp sent, 2 = IVR voice calls placed */
  escalation_level: number;
  created_at: string;
}

export interface NeedsAttention {
  title: string;
  description: string;
  type?: "EMERGENCY" | "MEDICATION" | "HOME" | "REFILL";
  reference_id?: string;
}

export interface Pulse {
  health: string;
  medication: string;
  medication_detail: string;
  appointments: string;
  appointment_detail: string;
  home: string;
  home_detail?: string | null;
  active_alerts: number;
  needs_attention?: NeedsAttention | null;
}

export type TimelineEventType =
  | "MEDICATION"
  | "CHECK_IN"
  | "REMINDER"
  | "EMERGENCY"
  | "HOME"
  | string;

export interface TimelineEvent {
  id: string;
  family_id: string;
  event_type: TimelineEventType;
  title: string;
  description?: string | null;
  severity: Severity;
  actor_id?: string | null;
  timestamp: string;
}

export interface DailyBriefing {
  id: string;
  family_id: string;
  briefing_date: string;
  adherence_pct?: number | null;
  summary: string;
  payload?: Record<string, unknown> | null;
  created_at: string;
}

// ─── AI & voice ──────────────────────────────────────────────────

export interface AIChatResponse {
  response: string;
  actions_taken: string[];
  context_used?: Record<string, unknown> | null;
  session_id?: string | null;
  provider?: "gemini" | "openai" | "local" | null;
}

export interface Capabilities {
  llm: "gemini" | "openai" | "local";
  stt: "openai" | "gemini" | null;
  tts: "elevenlabs" | "openai" | "google" | null;
  sms: string;
  demo_mode: boolean;
  realtime: boolean;
}

// ─── Document vault ──────────────────────────────────────────────

export type DocumentType =
  | "PRESCRIPTION"
  | "LAB_REPORT"
  | "DISCHARGE_SUMMARY"
  | "INSURANCE"
  | "BILL"
  | "OTHER";

export type OcrStatus = "PENDING" | "DONE" | "UNAVAILABLE" | "FAILED";

export interface ExtractedMedication {
  name: string;
  dosage?: string | null;
  frequency?: string | null;
  duration?: string | null;
  instructions?: string | null;
}

export interface ExtractedEntities {
  doctor?: string | null;
  date?: string | null;
  diagnosis?: string | null;
  doctor_notes?: string | null;
  medications: ExtractedMedication[];
  tests: string[];
  summary?: string | null;
}

export interface VaultDocument {
  id: string;
  family_id: string;
  uploaded_by?: string | null;
  title: string;
  doc_type: DocumentType;
  file_url: string;
  mime_type: string;
  size_bytes: number;
  ocr_status: OcrStatus;
  ocr_provider?: string | null;
  ocr_text?: string | null;
  extracted_entities?: ExtractedEntities | null;
  uploaded_at: string;
}

// ─── Home concierge ──────────────────────────────────────────────

export type ServiceType =
  | "ELECTRICITY_BILL"
  | "PLUMBING"
  | "MEDICINE_DELIVERY"
  | "GROCERY"
  | "TRANSPORT"
  | "OTHER";
export type ServiceStatus = "PENDING" | "IN_PROGRESS" | "PAID" | "COMPLETED";

export interface ServiceRequest {
  id: string;
  family_id: string;
  requested_by?: string | null;
  service_type: ServiceType;
  title?: string | null;
  description?: string | null;
  provider_name?: string | null;
  cost: number;
  due_date?: string | null;
  status: ServiceStatus;
  payment_reference?: string | null;
  paid_at?: string | null;
  created_at: string;
}

export interface PaymentInit {
  mode: "demo" | "razorpay";
  status: ServiceStatus;
  order_id?: string | null;
  key_id?: string | null;
  amount_paise?: number | null;
  currency: string;
  request: ServiceRequest;
}

// ─── Care circle & privacy ───────────────────────────────────────

export type ContactRelationship = "NEIGHBOR" | "LOCAL_DOCTOR" | "DRIVER" | "RELATIVE";

export interface TrustedContact {
  id: string;
  family_id: string;
  name: string;
  relationship: ContactRelationship;
  phone: string;
  can_receive_sos: boolean;
  address?: string | null;
}

export type PermissionModule = "HEALTH" | "LOCATION" | "FINANCIAL" | "MEDICATIONS" | "DOCUMENTS";

export interface Permission {
  id?: string | null;
  grantor_id: string;
  grantee_id: string;
  module: PermissionModule;
  can_view: boolean;
  can_edit: boolean;
  is_paused: boolean;
}

export interface PrivacyGrantee {
  user_id: string;
  name: string;
  role: UserRole;
  permissions: Permission[];
}

export interface PrivacyMatrix {
  grantor_id: string;
  grantor_name: string;
  modules: PermissionModule[];
  grantees: PrivacyGrantee[];
}

// ─── Messaging, notifications & realtime ─────────────────────────

export interface FamilyMessage {
  id: string;
  family_id: string;
  sender_id: string;
  sender_name: string;
  sender_role: UserRole;
  message_type: "TEXT" | "AUDIO";
  content?: string | null;
  audio_url?: string | null;
  created_at: string;
}

export interface AppNotification {
  id: string;
  family_id: string;
  kind: string;
  title: string;
  body?: string | null;
  severity: Severity;
  is_read: boolean;
  created_at: string;
}

export type RealtimeEventType =
  | "CONNECTED"
  | "PONG"
  | "SOS_TRIGGERED"
  | "SOS_ACKNOWLEDGED"
  | "SOS_RESOLVED"
  | "SOS_ESCALATED"
  | "MEDICATION_TAKEN"
  | "MEDICATION_MISSED"
  | "MEDICATION_SKIPPED"
  | "MEDICATION_CREATED"
  | "CHECK_IN"
  | "TIMELINE_EVENT"
  | "APPOINTMENT_CHANGED"
  | "MESSAGE_CREATED"
  | "DOCUMENT_UPLOADED"
  | "DOCUMENT_PROCESSED"
  | "SERVICE_REQUEST_CHANGED"
  | "PERMISSIONS_CHANGED"
  | "CONTACTS_CHANGED"
  | "NOTIFICATION"
  | "BRIEFING_READY";

export interface RealtimeEvent {
  id?: string;
  type: RealtimeEventType;
  family_id: string;
  data: Record<string, unknown>;
  ts?: string;
}

/** Error envelope returned by every failing API call. */
export interface ApiErrorBody {
  detail: string;
  code?: string | null;
  module?: PermissionModule;
  errors?: { field: string; message: string }[];
  request_id?: string;
}
