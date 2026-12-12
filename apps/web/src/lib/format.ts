export function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(d) - start(today)) / 86400000);
  if (diff === 0) return "Today";
  if (diff === -1) return "Yesterday";
  if (diff === 1) return "Tomorrow";
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
}

export function whenLabel(iso: string): string {
  return `${dayLabel(iso)}, ${timeOf(iso)}`;
}

export function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  return dayLabel(iso);
}

export function hhmmLabel(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function firstName(name?: string | null): string {
  return (name || "").split(/\s+/)[0] || "";
}

export function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const SERVICE_LABEL: Record<string, string> = {
  MEDICINE_DELIVERY: "Medicine delivery",
  TRANSPORT: "Ride / transport",
  PLUMBING: "Plumber",
  ELECTRICIAN: "Electrician",
  APPLIANCE_REPAIR: "Appliance repair",
  GROCERY: "Groceries & errands",
  ELECTRICITY_BILL: "Bill payment",
  OTHER: "Other help",
};

export const SERVICE_EMOJI: Record<string, string> = {
  MEDICINE_DELIVERY: "💊",
  TRANSPORT: "🚗",
  PLUMBING: "🚰",
  ELECTRICIAN: "💡",
  APPLIANCE_REPAIR: "🔧",
  GROCERY: "🛒",
  ELECTRICITY_BILL: "🧾",
  OTHER: "🤝",
};

export const MODULE_LABEL: Record<string, { label: string; detail: string }> = {
  HEALTH: { label: "Health & appointments", detail: "Doctor visits, vitals and medical profile" },
  MEDICATIONS: { label: "Medicines", detail: "What I take and whether I took it" },
  DOCUMENTS: { label: "Documents", detail: "Prescriptions, reports, insurance" },
  LOCATION: { label: "Location", detail: "Whether I'm home or away" },
  FINANCIAL: { label: "Home help & bills", detail: "Service requests and payments" },
};

/** A datetime-local default `days` from now at a tidy hour (computed lazily, outside render). */
export function defaultLocalInput(hoursFromNow: number, atHour?: number): string {
  const d = new Date(Date.now() + hoursFromNow * 3600000);
  if (atHour !== undefined) d.setHours(atHour, 0, 0, 0);
  else d.setMinutes(0, 0, 0);
  return toLocalInput(d);
}
