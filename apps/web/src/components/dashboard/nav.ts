import {
  Bell,
  CalendarDays,
  FileText,
  HandHelping,
  HeartPulse,
  History,
  LayoutDashboard,
  Lock,
  MessageCircle,
  Mic,
  Pill,
  ShieldAlert,
  Users,
} from "lucide-react";
import type { ElementType } from "react";

export type SectionKey =
  | "today"
  | "timeline"
  | "medicines"
  | "health"
  | "appointments"
  | "sos"
  | "help"
  | "documents"
  | "messages"
  | "inbox"
  | "family"
  | "privacy"
  | "voice";

export const SECTIONS: Array<{ key: SectionKey; label: string; icon: ElementType; group: string }> = [
  { key: "today", label: "Family Pulse", icon: LayoutDashboard, group: "Overview" },
  { key: "timeline", label: "Timeline", icon: History, group: "Overview" },
  { key: "inbox", label: "Notifications", icon: Bell, group: "Overview" },
  { key: "medicines", label: "Medicines", icon: Pill, group: "Care" },
  { key: "health", label: "Health readings", icon: HeartPulse, group: "Care" },
  { key: "appointments", label: "Appointments", icon: CalendarDays, group: "Care" },
  { key: "sos", label: "SOS", icon: ShieldAlert, group: "Care" },
  { key: "help", label: "Home help", icon: HandHelping, group: "Care" },
  { key: "documents", label: "Documents", icon: FileText, group: "Care" },
  { key: "messages", label: "Messages", icon: MessageCircle, group: "Together" },
  { key: "voice", label: "Family Voice", icon: Mic, group: "Together" },
  { key: "family", label: "Family & contacts", icon: Users, group: "Together" },
  { key: "privacy", label: "Privacy", icon: Lock, group: "Together" },
];
