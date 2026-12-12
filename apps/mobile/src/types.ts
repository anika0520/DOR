export interface StoryItem { kind: string; tone: string; text: string }
export interface Pulse {
  greeting?: string;
  story: StoryItem[];
  parent_name?: string | null;
  last_check_in?: { at: string; title: string; today: boolean } | null;
  doses_today?: { taken: number; missed: number; due: number; upcoming: number; total: number } | null;
}
export interface DoseSlot {
  medication_id: string;
  medication_name: string;
  dosage: string;
  time_local: string;
  scheduled_time: string;
  status: string;
  actioned_at?: string | null;
  instructions?: string | null;
}
export interface Appointment { id: string; doctor_name: string; specialty?: string | null; date: string; location?: string | null; status: string }
export interface Message { id: string; sender_id: string; sender_name: string; message_type: string; content?: string | null; audio_url?: string | null; created_at: string }
export interface Member { user_id: string; name: string; phone: string; role: string }
export interface SosUpdate { id: string; kind: string; message: string; created_at: string }
export interface SosAlert {
  id: string;
  triggered_by?: string | null;
  status: string;
  status_label?: string;
  category: string;
  is_drill: boolean;
  location_shared: boolean;
  responder_name?: string | null;
  responder_phone?: string | null;
  created_at: string;
  updates: SosUpdate[];
}
export interface ServiceRequest {
  id: string;
  service_type: string;
  title?: string | null;
  description?: string | null;
  status: string;
  provider_name?: string | null;
  provider_phone?: string | null;
  requested_by?: string | null;
  created_at: string;
}
export interface PendingAction { id: string; tool: string; summary: string; status: string }
export interface ChatReply { response: string; actions_taken: string[]; pending_actions: PendingAction[]; session_id?: string | null }
export interface Permission { module: string; can_view: boolean; can_edit: boolean; is_paused: boolean }
export interface PrivacyMatrix { grantees: Array<{ user_id: string; name: string; role: string; permissions: Permission[] }> }
export interface AccessLogEntry { id: string; summary: string; detail?: string | null; timestamp: string }
export type ReminderCategory = 'MEDICATION' | 'APPOINTMENT' | 'FAMILY_REMINDER' | 'CHECK_IN';
export interface VoiceClip { id: string; kind: string; phrase_key?: ReminderCategory | null; transcript?: string | null; audio_url?: string | null }
export interface VoiceProfile {
  id: string;
  display_name: string;
  relationship_label?: string | null;
  address_term?: string | null;
  status: string;
  is_active: boolean;
  phrase_categories: ReminderCategory[];
  clips: VoiceClip[];
}
export interface VoiceAlarmSettings {
  enabled: boolean;
  default_profile_id: string | null;
  category_profiles: Record<ReminderCategory, string | null>;
  category_enabled: Record<ReminderCategory, boolean>;
  alarm_tone: string;
  vibrate: boolean;
  snooze_minutes: number;
  repeat_count: number;
  repeat_interval_minutes: number;
  escalate_to_family: boolean;
  quiet_hours_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
}
export const SERVICE_LABEL: Record<string, string> = {
  MEDICINE_DELIVERY: 'Medicine delivery', TRANSPORT: 'A ride', PLUMBING: 'Plumber', ELECTRICIAN: 'Electrician',
  APPLIANCE_REPAIR: 'Appliance repair', GROCERY: 'Groceries', ELECTRICITY_BILL: 'Bill payment', OTHER: 'Other help',
};
export const SERVICE_EMOJI: Record<string, string> = {
  MEDICINE_DELIVERY: '💊', TRANSPORT: '🚗', PLUMBING: '🚰', ELECTRICIAN: '💡', APPLIANCE_REPAIR: '🔧', GROCERY: '🛒', ELECTRICITY_BILL: '🧾', OTHER: '🤝',
};
export const CATEGORY_LABEL: Record<ReminderCategory, string> = {
  MEDICATION: 'Medicine reminders', APPOINTMENT: 'Doctor appointments', FAMILY_REMINDER: 'Family reminders', CHECK_IN: 'Daily check-in',
};
export function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
export function hhmm(hm: string): string {
  const [h, m] = hm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
export function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h} hr ago` : new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });
}
export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const t = new Date();
  const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()) / 86400000);
  return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}
export const firstName = (n?: string | null) => (n || '').split(/\s+/)[0] || '';

export interface HelpersToday {
  coming: Array<{ request_id: string; title: string; service_type: string; status: string; helper_name?: string | null; helper_phone?: string | null; verified: boolean; preferred_time?: string | null; awaiting_confirmation: boolean }>;
  bills: Array<{ request_id: string; title: string; amount: number; due_date?: string | null; payment_requested_at?: string | null }>;
}
export interface Vital { id: string; kind: string; label: string; flag?: 'HIGH' | 'LOW' | null; measured_at: string }
export interface LocationInfo { sharing_enabled?: boolean; status: string; geofence?: { configured: boolean } }
