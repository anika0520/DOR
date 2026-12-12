export type StoryTone = "good" | "neutral" | "attention" | "critical";

export interface StoryItem {
  kind: string;
  tone: StoryTone;
  text: string;
  ref_id?: string | null;
}

export interface Pulse {
  greeting?: string;
  story: StoryItem[];
  all_clear: boolean;
  parent_name?: string | null;
  last_check_in?: { at: string; title: string; note?: string | null; today: boolean } | null;
  doses_today?: { taken: number; missed: number; due: number; upcoming: number; total: number } | null;
  open_requests: number;
  active_sos: Array<{ id: string; status: string; status_label: string; is_drill: boolean; created_at: string }>;
  health: string;
  medication: string;
  medication_detail: string;
  appointments: string;
  appointment_detail: string;
  home: string;
  home_detail?: string | null;
  active_alerts: number;
  activity?: { active_today: boolean; last_active_at: string; last_activity?: string | null } | null;
  vitals_alerts?: VitalAlert[];
}

export interface Member {
  user_id: string;
  name: string;
  phone: string;
  role: string;
}

export interface Family {
  id: string;
  name: string;
  city?: string | null;
  invite_code: string;
}

export interface DoseSlot {
  medication_id: string;
  medication_name: string;
  dosage: string;
  time_local: string;
  scheduled_time: string;
  status: "TAKEN" | "MISSED" | "SKIPPED" | "DUE" | "UPCOMING" | string;
  event_id?: string | null;
  actioned_at?: string | null;
  instructions?: string | null;
}

export interface Medication {
  id: string;
  name: string;
  dosage: string;
  schedule: string;
  reminder_times?: string | null;
  is_active: boolean;
  stock: number;
  instructions?: string | null;
  prescribed_by?: string | null;
}

export interface Adherence {
  days: Array<{ date: string; taken: number; missed: number; skipped: number; total: number; adherence_pct: number | null }>;
  overall_pct: number | null;
  taken: number;
  missed: number;
  skipped: number;
  streak_days: number;
}

export interface Appointment {
  id: string;
  doctor_name: string;
  specialty?: string | null;
  date: string;
  location?: string | null;
  status: string;
  notes?: string | null;
  transport_required: boolean;
  outcome_notes?: string | null;
  follow_up_of_id?: string | null;
}

export interface TimelineEvent {
  id: string;
  event_type: string;
  title: string;
  description?: string | null;
  severity: string;
  actor_id?: string | null;
  timestamp: string;
}

export interface SosUpdate {
  id: string;
  kind: string;
  status?: string | null;
  message: string;
  actor_name?: string | null;
  created_at: string;
}

export interface SosAlert {
  id: string;
  triggered_by?: string | null;
  triggered_by_name?: string | null;
  status: string;
  status_label?: string;
  note?: string | null;
  category: string;
  is_drill: boolean;
  location_shared: boolean;
  latitude?: number | null;
  longitude?: number | null;
  responder_name?: string | null;
  responder_phone?: string | null;
  acknowledged_at?: string | null;
  resolved_at?: string | null;
  cancelled_at?: string | null;
  resolution_notes?: string | null;
  escalation_level: number;
  created_at: string;
  updates: SosUpdate[];
}

export interface ServiceRequest {
  id: string;
  requested_by?: string | null;
  service_type: string;
  title?: string | null;
  description?: string | null;
  provider_name?: string | null;
  provider_phone?: string | null;
  provider_verified?: boolean | null;
  provider_id?: string | null;
  cost: number;
  due_date?: string | null;
  status: string;
  address?: string | null;
  preferred_time?: string | null;
  status_note?: string | null;
  history?: Array<{ status: string; at: string; by?: string | null; note?: string | null }> | null;
  payment_requested_at?: string | null;
  payment_requested_by?: string | null;
  document_id?: string | null;
  order_items?: Array<{ medication_id: string; name: string; dosage: string; quantity: number }> | null;
  paid_at?: string | null;
  created_at: string;
}

export interface Provider {
  id: string;
  name: string;
  phone: string;
  categories: string[];
  area?: string | null;
  notes?: string | null;
  is_verified: boolean;
  is_active: boolean;
}

export interface TrustedContact {
  id: string;
  name: string;
  relationship: string;
  phone: string;
  can_receive_sos: boolean;
  address?: string | null;
}

export interface Message {
  id: string;
  sender_id: string;
  sender_name: string;
  sender_role: string;
  message_type: "TEXT" | "AUDIO" | "PRESENCE" | string;
  content?: string | null;
  audio_url?: string | null;
  created_at: string;
}

export interface Notification {
  id: string;
  kind: string;
  title: string;
  body?: string | null;
  severity: string;
  is_read: boolean;
  created_at: string;
}

export interface DocumentItem {
  id: string;
  title: string;
  doc_type: string;
  file_url: string;
  mime_type: string;
  size_bytes: number;
  ocr_status: string;
  extracted_entities?: { doctor?: string | null; diagnosis?: string | null; medications?: Array<{ name: string }> } | null;
  uploaded_at: string;
}

export interface PendingAction {
  id: string;
  tool: string;
  summary: string;
  status: string;
  expires_at: string;
}

export interface ChatReply {
  response: string;
  actions_taken: string[];
  pending_actions: PendingAction[];
  sources: Array<{ document_id: string; title: string; doc_type?: string | null; snippet: string }>;
  provider?: string | null;
  session_id?: string | null;
}

export interface Permission {
  module: string;
  can_view: boolean;
  can_edit: boolean;
  is_paused: boolean;
}

export interface PrivacyMatrix {
  grantor_id: string;
  grantor_name: string;
  modules: string[];
  grantees: Array<{ user_id: string; name: string; role: string; permissions: Permission[] }>;
}

export interface AccessLogEntry {
  id: string;
  action: string;
  summary: string;
  detail?: string | null;
  timestamp: string;
}

export interface Briefing {
  id: string;
  briefing_date: string;
  adherence_pct?: number | null;
  summary: string;
  created_at: string;
}

export interface LocationInfo {
  parent_name?: string | null;
  status: "HOME" | "AWAY" | "UNKNOWN" | string;
  last_updated?: string | null;
  distance_from_home_m?: number | null;
  is_stale: boolean;
  latitude?: number | null;
  longitude?: number | null;
  sharing_enabled?: boolean;
  geofence?: { configured: boolean; home_lat?: number | null; home_lng?: number | null; radius_meters: number };
}

export interface SharedWithMe {
  grantor_id: string;
  grantor_name: string;
  permissions: Permission[];
}

export interface DocumentHit {
  document: DocumentItem;
  score: number;
  snippet: string;
  match: string;
}

// ─── Family Voice ────────────────────────────────────────────────

export type ReminderCategory = "MEDICATION" | "APPOINTMENT" | "FAMILY_REMINDER" | "CHECK_IN";

export interface VoiceClip {
  id: string;
  kind: "PHRASE" | "SAMPLE" | string;
  phrase_key?: ReminderCategory | null;
  transcript?: string | null;
  mime_type: string;
  size_bytes: number;
  audio_url?: string | null;
  created_at: string;
}

export interface VoiceProfile {
  id: string;
  owner_user_id: string;
  owner_name: string;
  display_name: string;
  relationship_label?: string | null;
  address_term?: string | null;
  status: "ACTIVE" | "REVOKED" | string;
  is_active: boolean;
  is_mine: boolean;
  can_listen: boolean;
  consent_given_at: string;
  consent_version: string;
  consent_revoked_at?: string | null;
  synthesis_enabled: boolean;
  phrase_categories: ReminderCategory[];
  clips: VoiceClip[];
  created_at: string;
}

export interface VoiceCapabilities {
  synthesis_available: boolean;
  synthesis_unavailable_reason?: string | null;
  consent_version: string;
  consent_statement: string;
  synthesis_consent_statement: string;
  categories: Array<{ key: ReminderCategory; label: string; script: string }>;
  max_clip_mb: number;
  max_clips_per_profile: number;
  alarm_tones: string[];
}

export interface VoiceAlarmSettings {
  user_id?: string;
  enabled: boolean;
  default_profile_id: string | null;
  category_profiles: Record<ReminderCategory, string | null>;
  category_enabled: Record<ReminderCategory, boolean>;
  alarm_tone: "CHIME" | "BELL" | "SOFT" | string;
  vibrate: boolean;
  snooze_minutes: number;
  repeat_count: number;
  repeat_interval_minutes: number;
  escalate_to_family: boolean;
  quiet_hours_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
  updated_at?: string | null;
}

export interface VoicePlanItem {
  key: string;
  category: ReminderCategory;
  due_at: string;
  local_time: string;
  title: string;
  body: string;
  already_done: boolean;
  speech: {
    mode: "RECORDED" | "SYNTHESIZED" | "FALLBACK";
    profile_id: string | null;
    profile_name: string | null;
    phrase_clip_id: string | null;
    phrase_transcript: string | null;
    device_speech_text: string | null;
    full_text: string;
    render_available: boolean;
    fallback_reason: string | null;
  };
  completion: { type: string; medication_id?: string; slot_time?: string; reminder_id?: string; appointment_id?: string };
}

export interface VoicePlan {
  generated_at: string;
  valid_until: string;
  timezone: string;
  settings: VoiceAlarmSettings;
  synthesis_available: boolean;
  items: VoicePlanItem[];
}

export interface VoiceAlarmEvent {
  id: string;
  reminder_key: string;
  category: ReminderCategory;
  action: string;
  detail?: string | null;
  occurred_at: string;
  user_name?: string | null;
}

export interface FamilyReminder {
  id: string;
  title: string;
  note?: string | null;
  due_at: string;
  repeat: "NONE" | "DAILY" | "WEEKLY" | string;
  is_active: boolean;
  completed_at?: string | null;
  created_by?: string | null;
}

export type VitalKind = "BLOOD_PRESSURE" | "BLOOD_SUGAR" | "WEIGHT";

export interface Vital {
  id: string;
  kind: VitalKind;
  systolic?: number | null;
  diastolic?: number | null;
  pulse?: number | null;
  value?: number | null;
  context?: "FASTING" | "AFTER_MEAL" | "RANDOM" | null;
  note?: string | null;
  measured_at: string;
  recorded_by?: string | null;
  flag?: "HIGH" | "LOW" | null;
  label: string;
}

export interface VitalAlert {
  kind: VitalKind | string;
  severity: "IMPORTANT" | "INFO" | string;
  text: string;
}

export interface VitalSummary {
  kinds: Record<string, { count_week: number; latest?: Vital | null }>;
  alerts: VitalAlert[];
  disclaimer: string;
}

export interface HelpersToday {
  coming: Array<{
    request_id: string;
    title: string;
    service_type: string;
    status: string;
    helper_name?: string | null;
    helper_phone?: string | null;
    verified: boolean;
    preferred_time?: string | null;
    awaiting_confirmation: boolean;
  }>;
  bills: Array<{ request_id: string; title: string; amount: number; due_date?: string | null; payment_requested_at?: string | null }>;
}

export interface VaultAnswer {
  found: boolean;
  answer: string;
  intent?: string | null;
  sources: Array<{ document_id: string; title: string; doc_type: string; snippet: string }>;
}

export interface MedicationDiff {
  document_id: string;
  document_title: string;
  doctor?: string | null;
  date?: string | null;
  start: Array<{ name: string; dosage?: string | null; frequency?: string | null; schedule: string; duration?: string | null }>;
  continue: Array<{
    medication_id: string;
    name: string;
    prescribed_name: string;
    current_strength?: string | null;
    prescribed_strength?: string | null;
    current_dosage: string;
    current_schedule: string;
    prescribed_dosage: string;
    prescribed_schedule: string;
    changed: boolean;
  }>;
  stop: Array<{ medication_id: string; name: string; dosage: string; schedule: string }>;
  note: string;
}

export interface RefillPreview {
  items: Array<{ medication_id: string; name: string; dosage: string; schedule: string; stock: number; quantity: number; prescription_id?: string | null }>;
  prescription?: { document_id: string; title: string } | null;
  prescription_on_file: boolean;
}

export interface PaymentInit {
  mode: "razorpay" | "demo";
  status: string;
  order_id?: string | null;
  key_id?: string | null;
  amount_paise?: number | null;
  request: ServiceRequest;
}
