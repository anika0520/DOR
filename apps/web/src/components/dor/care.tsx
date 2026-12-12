"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  Heart,
  Home,
  MessageCircle,
  Phone,
  Pill,
  Play,
  ShieldAlert,
  Sparkles,
  Square,
} from "lucide-react";
import { apiFetch, api, errorMessage } from "@/lib/api";
import { ago, hhmmLabel, timeOf, whenLabel, SERVICE_EMOJI, SERVICE_LABEL } from "@/lib/format";
import type { DoseSlot, Provider, ServiceRequest, SosAlert, StoryItem } from "@/lib/types";
import { Badge, Button, CallLink, cx, Dot, Field, inputClass, Sheet, useToast } from "./ui";

// ─── Pulse story ─────────────────────────────────────────────────

const STORY_ICON: Record<string, React.ElementType> = {
  SOS: ShieldAlert,
  CHECK_IN: Heart,
  MEDICATION: Pill,
  REFILL: Pill,
  APPOINTMENT: CalendarDays,
  HOME: Home,
  MESSAGE: MessageCircle,
  ALL_CLEAR: CheckCircle2,
};

const STORY_TONE: Record<string, string> = {
  critical: "bg-crimson-soft text-crimson",
  attention: "bg-amber-soft text-amber",
  good: "bg-sage-soft text-sage",
  neutral: "bg-sand text-ink-soft",
};

export function Story({ items, large, onSelect }: { items: StoryItem[]; large?: boolean; onSelect?: (item: StoryItem) => void }) {
  return (
    <ul className={cx("divide-y divide-linen/70", large ? "text-lg" : "text-[0.95rem]")}>
      {items.map((item, i) => {
        const Icon = STORY_ICON[item.kind] || Sparkles;
        const clickable = Boolean(onSelect && item.kind !== "ALL_CLEAR");
        const content = (
          <>
            <span className={cx("grid shrink-0 place-items-center rounded-2xl", STORY_TONE[item.tone], large ? "h-11 w-11" : "h-9 w-9")}>
              <Icon className={large ? "h-5 w-5" : "h-4 w-4"} aria-hidden />
            </span>
            <span className={cx("flex-1 leading-snug", item.kind === "ALL_CLEAR" ? "text-stone" : "text-ink")}>{item.text}</span>
          </>
        );
        return (
          <li key={`${item.kind}-${i}`} className="animate-rise" style={{ animationDelay: `${i * 40}ms` }}>
            {clickable ? (
              <button onClick={() => onSelect?.(item)} className="flex w-full items-center gap-3.5 py-3 text-left hover:bg-cream/60">
                {content}
              </button>
            ) : (
              <div className="flex items-center gap-3.5 py-3">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ─── Steppers ────────────────────────────────────────────────────

export function Stepper({ steps, current, failed }: { steps: string[]; current: number; failed?: boolean }) {
  return (
    <ol className="flex items-center gap-1.5" aria-label="Progress">
      {steps.map((label, i) => {
        const done = i < current || (i === current && i === steps.length - 1 && !failed);
        const active = i === current;
        return (
          <li key={label} className="flex flex-1 flex-col gap-1.5">
            <span
              className={cx(
                "h-1.5 rounded-full transition-colors",
                failed && active ? "bg-stone" : done || active ? "bg-terra" : "bg-linen",
                active && !done && !failed && "animate-pulse",
              )}
            />
            <span className={cx("text-[0.7rem] font-semibold leading-tight", active ? "text-ink" : "text-stone")} aria-current={active ? "step" : undefined}>
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// ─── SOS incident ────────────────────────────────────────────────

const SOS_STEPS = ["Help requested", "Family saw it", "Responder assigned", "Help on the way", "Resolved"];
const SOS_INDEX: Record<string, number> = { ACTIVE: 0, ACKNOWLEDGED: 1, RESPONDER_ASSIGNED: 2, IN_PROGRESS: 3, RESOLVED: 4, CANCELLED: 4, FALSE_ALARM: 4 };
const CATEGORY_LABEL: Record<string, string> = { MEDICAL: "Medical", FALL: "Fall", SECURITY: "Safety", FIRE: "Fire", OTHER: "Emergency" };

export interface ResponderOption {
  id: string;
  label: string;
  kind: "contact" | "member";
  phone?: string;
}

export function SosIncident({
  alert,
  familyId,
  viewer,
  responders = [],
  onChanged,
}: {
  alert: SosAlert;
  familyId: string;
  viewer: "parent" | "child";
  responders?: ResponderOption[];
  onChanged: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [note, setNote] = useState("");
  const [choice, setChoice] = useState("");
  const base = `/family/${familyId}/sos/${alert.id}`;
  const open = ["ACTIVE", "ACKNOWLEDGED", "RESPONDER_ASSIGNED", "IN_PROGRESS"].includes(alert.status);

  const act = async (key: string, path: string, body: unknown, success: string) => {
    setBusy(key);
    try {
      await api(path, { method: "POST", json: body });
      toast(success);
      onChanged();
      return true;
    } catch (err) {
      toast(errorMessage(err), "error");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const assign = async () => {
    const option = responders.find((r) => r.id === choice);
    if (!option) return;
    const body = option.kind === "contact" ? { contact_id: option.id, note: note || undefined } : { user_id: option.id, note: note || undefined };
    if (await act("assign", `${base}/assign`, body, `${option.label} assigned`)) {
      setAssignOpen(false);
      setNote("");
    }
  };

  const updates = [...alert.updates].reverse();
  return (
    <article
      className={cx(
        "overflow-hidden rounded-3xl border bg-white shadow-card",
        alert.is_drill ? "border-amber/40" : open ? "border-crimson/40" : "border-linen",
      )}
      aria-label="Emergency incident"
    >
      <div className={cx("flex flex-wrap items-center gap-3 px-5 py-4", alert.is_drill ? "bg-amber-soft" : open ? "bg-crimson-soft" : "bg-sand/60")}>
        <span
          className={cx(
            "grid h-11 w-11 place-items-center rounded-2xl text-white",
            alert.is_drill ? "bg-amber" : open ? "animate-pulse-ring bg-crimson" : "bg-stone",
          )}
        >
          <ShieldAlert className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className={cx("font-display text-lg font-semibold", alert.is_drill ? "text-amber" : open ? "text-crimson" : "text-ink")}>
            {alert.is_drill ? "Practice drill · " : ""}
            {viewer === "parent" ? "Your SOS" : `${alert.triggered_by_name?.split(" ")[0] || "Someone"} needs help`} · {CATEGORY_LABEL[alert.category] || "Emergency"}
          </p>
          <p className="text-sm text-ink-soft">
            {alert.status_label} · started {ago(alert.created_at)}
            {alert.location_shared ? "" : " · location not shared"}
          </p>
        </div>
        {alert.location_shared && alert.latitude != null && (
          <a
            className="rounded-xl bg-white/80 px-3 py-2 text-sm font-semibold text-ink hover:bg-white"
            href={`https://maps.google.com/?q=${alert.latitude},${alert.longitude}`}
            target="_blank"
            rel="noreferrer"
          >
            Open map
          </a>
        )}
      </div>

      <div className="space-y-5 px-5 py-5">
        <Stepper steps={SOS_STEPS} current={SOS_INDEX[alert.status] ?? 0} failed={alert.status === "CANCELLED"} />
        {alert.note && <p className="rounded-2xl bg-cream px-4 py-3 text-sm text-ink">“{alert.note}”</p>}
        {alert.responder_name && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-linen px-4 py-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-stone">Responder</p>
              <p className="font-semibold text-ink">{alert.responder_name}</p>
            </div>
            {alert.responder_phone && (
              <CallLink phone={alert.responder_phone} className="inline-flex items-center gap-1.5 rounded-xl bg-sage-soft px-3 py-2 text-sm font-semibold text-sage">
                <Phone className="h-4 w-4" aria-hidden /> Call
              </CallLink>
            )}
          </div>
        )}

        {open && viewer === "child" && (
          <div className="flex flex-wrap gap-2">
            {alert.status === "ACTIVE" && (
              <Button variant="danger" loading={busy === "ack"} onClick={() => act("ack", `${base}/acknowledge`, {}, "Acknowledged — they'll see you're on it")}>
                I&apos;m on it
              </Button>
            )}
            {alert.status !== "IN_PROGRESS" && (
              <Button variant="secondary" onClick={() => setAssignOpen(true)} disabled={!responders.length}>
                {alert.responder_name ? "Reassign responder" : "Assign responder"}
              </Button>
            )}
            {(alert.status === "RESPONDER_ASSIGNED" || alert.status === "ACKNOWLEDGED") && (
              <Button variant="secondary" loading={busy === "start"} onClick={() => act("start", `${base}/start`, {}, "Marked as help on the way")}>
                Help is on the way
              </Button>
            )}
            <Button variant="success" onClick={() => setResolveOpen(true)}>
              Mark resolved
            </Button>
          </div>
        )}
        {open && viewer === "parent" && alert.status !== "IN_PROGRESS" && (
          <Button variant="secondary" size="lg" className="w-full" loading={busy === "cancel"} onClick={() => act("cancel", `${base}/cancel`, { resolution_notes: "I'm okay now" }, "SOS cancelled. Your family has been told you're okay.")}>
            I&apos;m okay now — cancel SOS
          </Button>
        )}
        {!open && alert.resolution_notes && <p className="text-sm text-ink-soft">Outcome: {alert.resolution_notes}</p>}

        {updates.length > 0 && (
          <details className="group" open={viewer === "child" && open}>
            <summary className="cursor-pointer list-none text-sm font-semibold text-ink-soft hover:text-ink">
              Incident log ({updates.length}) <span className="text-stone group-open:hidden">▸</span>
              <span className="hidden text-stone group-open:inline">▾</span>
            </summary>
            <ol className="mt-3 space-y-2.5 border-l-2 border-linen pl-4">
              {updates.map((u) => (
                <li key={u.id} className="text-sm">
                  <span className="mr-2 text-xs font-semibold text-stone">{timeOf(u.created_at)}</span>
                  <span className={cx(u.kind === "ESCALATION" ? "font-semibold text-crimson" : u.kind === "DELIVERY" ? "text-ink-soft" : "text-ink")}>
                    {u.message}
                  </span>
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>

      <Sheet
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        title="Who will respond?"
        description="They will see it in DOR. Trusted contacts get an SMS when an SMS provider is configured — otherwise please call them."
        footer={
          <>
            <Button variant="ghost" onClick={() => setAssignOpen(false)}>
              Cancel
            </Button>
            <Button onClick={assign} loading={busy === "assign"} disabled={!choice}>
              Assign
            </Button>
          </>
        }
      >
        <div className="space-y-2" role="radiogroup" aria-label="Responder">
          {responders.map((r) => (
            <label
              key={r.id}
              className={cx(
                "flex cursor-pointer items-center justify-between gap-3 rounded-2xl border px-4 py-3",
                choice === r.id ? "border-terra bg-terra-soft/40" : "border-linen hover:bg-cream",
              )}
            >
              <span>
                <span className="block font-semibold text-ink">{r.label}</span>
                <span className="text-xs text-stone">{r.kind === "contact" ? "Trusted contact" : "Family member"}</span>
              </span>
              <input type="radio" name="responder" className="h-5 w-5 accent-[#c4553b]" checked={choice === r.id} onChange={() => setChoice(r.id)} />
            </label>
          ))}
        </div>
        <div className="mt-4">
          <Field label="Note (optional)">{(id) => <input id={id} className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Please check on her right away" />}</Field>
        </div>
      </Sheet>
      <Sheet
        open={resolveOpen}
        onClose={() => setResolveOpen(false)}
        title="Close this emergency"
        description="Write what happened so the family has a record."
        footer={
          <>
            <Button variant="ghost" onClick={() => setResolveOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="success"
              loading={busy === "resolve"}
              onClick={async () => {
                if (await act("resolve", `${base}/resolve`, { resolution_notes: note || undefined }, "Emergency resolved")) setResolveOpen(false);
              }}
            >
              Confirm resolved
            </Button>
          </>
        }
      >
        <Field label="Resolution notes">
          {(id) => <textarea id={id} rows={3} className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Neighbour checked in, she is resting and fine." />}
        </Field>
      </Sheet>
    </article>
  );
}

// ─── Assistance requests ─────────────────────────────────────────

const REQ_STEPS = ["Requested", "Accepted", "In progress", "Done", "Confirmed"];
const REQ_INDEX: Record<string, number> = { PENDING: 0, ASSIGNED: 1, IN_PROGRESS: 2, COMPLETED: 3, CONFIRMED: 4, PAID: 3, CANCELLED: 0 };
export const REQ_COPY: Record<string, { label: string; tone: "attention" | "info" | "good" | "neutral" | "brand" }> = {
  PENDING: { label: "Finding a provider", tone: "attention" },
  ASSIGNED: { label: "Provider accepted", tone: "info" },
  IN_PROGRESS: { label: "In progress", tone: "info" },
  COMPLETED: { label: "Waiting for your confirmation", tone: "brand" },
  CONFIRMED: { label: "Done", tone: "good" },
  PAID: { label: "Paid", tone: "good" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

export function RequestCard({
  req,
  familyId,
  viewer,
  viewerId,
  onChanged,
}: {
  req: ServiceRequest;
  familyId: string;
  viewer: "parent" | "child";
  viewerId?: string;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [matches, setMatches] = useState<Provider[] | null>(null);
  const [choice, setChoice] = useState("");
  const [note, setNote] = useState("");
  const base = `/family/${familyId}/service-requests/${req.id}`;
  const copy = REQ_COPY[req.status] || { label: req.status, tone: "neutral" as const };
  const isBill = req.service_type === "ELECTRICITY_BILL";
  const canConfirm = req.status === "COMPLETED" && (viewer === "parent" || req.requested_by === viewerId);

  const act = async (key: string, path: string, body: unknown, success: string) => {
    setBusy(key);
    try {
      await api(path, { method: "POST", json: body });
      toast(success);
      onChanged();
      return true;
    } catch (err) {
      toast(errorMessage(err), "error");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const pay = async () => {
    setBusy("pay");
    try {
      const mode = await startPayment(familyId, req.id, req.title || "DOR bill");
      toast(mode === "demo" ? "Paid (demo payment — no money moved)" : "Payment confirmed");
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const openAssign = async () => {
    setAssignOpen(true);
    try {
      setMatches(await api<Provider[]>(`${base}/matches`));
    } catch (err) {
      toast(errorMessage(err), "error");
      setMatches([]);
    }
  };

  return (
    <Card className="p-5">
      <div className="flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-sand text-xl" aria-hidden>
          {SERVICE_EMOJI[req.service_type] || "🤝"}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className={cx("font-semibold text-ink", viewer === "parent" && "text-lg")}>{req.title || SERVICE_LABEL[req.service_type]}</p>
            <Badge tone={copy.tone}>{copy.label}</Badge>
          </div>
          {req.order_items?.length ? (
            <ul className="mt-1 space-y-0.5 text-sm text-ink-soft">
              {req.order_items.map((i) => (
                <li key={i.medication_id}>
                  {i.name} · {i.dosage} × {i.quantity}
                </li>
              ))}
              <li className="text-xs text-stone">{req.document_id ? "Prescription attached from the Vault" : "No prescription attached"}</li>
            </ul>
          ) : (
            req.description && req.description !== req.title && <p className="mt-0.5 line-clamp-2 text-sm text-stone">{req.description}</p>
          )}
          {req.payment_requested_at && !["PAID", "CANCELLED"].includes(req.status) && <p className="mt-1 text-xs font-semibold text-amber">Payment requested {ago(req.payment_requested_at)}</p>}
          <p className="mt-1 text-xs text-stone">
            {SERVICE_LABEL[req.service_type]} · {ago(req.created_at)}
            {req.preferred_time ? ` · ${req.preferred_time}` : ""}
            {req.cost ? ` · ₹${req.cost.toLocaleString("en-IN")}` : ""}
          </p>
        </div>
      </div>

      {!isBill && req.status !== "CANCELLED" && (
        <div className="mt-4">
          <Stepper steps={REQ_STEPS} current={REQ_INDEX[req.status] ?? 0} />
        </div>
      )}

      {req.provider_name && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-cream px-4 py-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 font-semibold text-ink">
              {req.provider_name}
              {req.provider_verified && (
                <Badge tone="good">
                  <Check className="h-3 w-3" aria-hidden /> Verified by family
                </Badge>
              )}
            </p>
            {req.status_note && !req.status_note.startsWith("appointment:") && <p className="truncate text-sm text-stone">{req.status_note}</p>}
          </div>
          {req.provider_phone && (
            <CallLink phone={req.provider_phone} numberClassName="hidden font-normal opacity-80 sm:inline" className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-sm font-semibold text-ink">
              <Phone className="h-4 w-4" aria-hidden /> Call
            </CallLink>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {canConfirm && (
          <Button variant="success" size={viewer === "parent" ? "lg" : "md"} loading={busy === "confirm"} onClick={() => act("confirm", `${base}/confirm`, {}, "Thank you — marked as done")}>
            <CheckCircle2 className="h-5 w-5" aria-hidden /> Yes, it&apos;s done
          </Button>
        )}
        {(isBill || Boolean(req.payment_requested_at)) && !["PAID", "CANCELLED"].includes(req.status) && req.cost > 0 && (
          <Button size={viewer === "parent" ? "lg" : "sm"} loading={busy === "pay"} onClick={pay}>
            Pay ₹{req.cost.toLocaleString("en-IN")}
          </Button>
        )}
        {viewer === "child" && !isBill && (
          <>
            {(req.status === "PENDING" || req.status === "ASSIGNED") && (
              <Button variant={req.status === "PENDING" ? "primary" : "secondary"} size="sm" onClick={openAssign}>
                {req.status === "PENDING" ? "Find provider" : "Change provider"}
              </Button>
            )}
            {req.status === "ASSIGNED" && (
              <Button variant="secondary" size="sm" loading={busy === "start"} onClick={() => act("start", `${base}/start`, {}, "Marked in progress")}>
                Provider started
              </Button>
            )}
            {(req.status === "ASSIGNED" || req.status === "IN_PROGRESS") && (
              <Button variant="secondary" size="sm" loading={busy === "complete"} onClick={() => act("complete", `${base}/complete`, {}, "Marked done — waiting for confirmation")}>
                Provider finished
              </Button>
            )}
          </>
        )}
        {["PENDING", "ASSIGNED", "IN_PROGRESS"].includes(req.status) && !isBill && (
          <Button variant="ghost" size="sm" loading={busy === "cancel"} onClick={() => act("cancel", `${base}/cancel`, {}, "Request cancelled")}>
            Cancel request
          </Button>
        )}
      </div>

      <Sheet
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        title="Choose a provider"
        description="Providers from your family's own trusted list. Call them first, then record who accepted."
        footer={
          <>
            <Button variant="ghost" onClick={() => setAssignOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!choice}
              loading={busy === "assign"}
              onClick={async () => {
                if (await act("assign", `${base}/assign`, { provider_id: choice, note: note || undefined }, "Provider recorded as accepted")) setAssignOpen(false);
              }}
            >
              They accepted
            </Button>
          </>
        }
      >
        {matches === null ? (
          <p className="text-sm text-stone">Finding providers…</p>
        ) : matches.length === 0 ? (
          <p className="rounded-2xl bg-cream p-4 text-sm text-ink-soft">
            No one in your family list offers {SERVICE_LABEL[req.service_type]?.toLowerCase()} yet. Add a provider in the Home help tab.
          </p>
        ) : (
          <div className="space-y-2">
            {matches.map((p) => (
              <label key={p.id} className={cx("flex cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3", choice === p.id ? "border-terra bg-terra-soft/40" : "border-linen hover:bg-cream")}>
                <input type="radio" name="provider" className="h-5 w-5 accent-[#c4553b]" checked={choice === p.id} onChange={() => setChoice(p.id)} />
                <span className="flex-1">
                  <span className="flex items-center gap-2 font-semibold text-ink">
                    {p.name} {p.is_verified ? <Badge tone="good">Verified</Badge> : <Badge tone="attention">Not verified</Badge>}
                  </span>
                  <span className="text-xs text-stone">
                    {p.phone}
                    {p.area ? ` · ${p.area}` : ""}
                  </span>
                </span>
                <CallLink phone={p.phone} showNumber={false} ariaLabel={`Call ${p.name}`} className="rounded-xl bg-sand px-3 py-1.5 text-xs font-semibold text-ink">
                  Call
                </CallLink>
              </label>
            ))}
            <div className="pt-2">
              <Field label="What did they say? (optional)">{(id) => <input id={id} className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Coming at 5 PM" />}</Field>
            </div>
          </div>
        )}
      </Sheet>
    </Card>
  );
}

/**
 * Pay a family request. With Razorpay keys configured this opens Razorpay Checkout (UPI, cards and
 * netbanking) and verifies the signature on the server; in demo mode the server settles it at once.
 */
export async function startPayment(familyId: string, requestId: string, description: string): Promise<"demo" | "razorpay"> {
  const base = `/family/${familyId}/service-requests/${requestId}`;
  const init = await api<{ mode: string; order_id?: string; key_id?: string; amount_paise?: number }>(`${base}/pay`, { method: "POST" });
  if (init.mode === "demo") return "demo";
  await openRazorpay(init.key_id!, init.order_id!, init.amount_paise!, description, async (r) => {
    await api(`${base}/pay/confirm`, { method: "POST", json: r });
  });
  return "razorpay";
}

interface RazorpayResult {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

/** Razorpay Checkout (only used when the server is configured with Razorpay keys). */
function openRazorpay(key: string, orderId: string, amount: number, description: string, onPaid: (r: RazorpayResult) => Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    const w = window as unknown as { Razorpay?: new (opts: unknown) => { open: () => void } };
    const launch = () => {
      if (!w.Razorpay) return reject(new Error("Payment window couldn't load. Please try again."));
      const rzp = new w.Razorpay({
        key,
        order_id: orderId,
        amount,
        currency: "INR",
        name: "DOR",
        description,
        handler: (r: RazorpayResult) => onPaid(r).then(resolve, reject),
        modal: { ondismiss: () => reject(new Error("Payment cancelled")) },
      });
      rzp.open();
    };
    if (w.Razorpay) return launch();
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = launch;
    script.onerror = () => reject(new Error("Payment window couldn't load. Please try again."));
    document.body.appendChild(script);
  });
}

function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cx("rounded-3xl border border-linen bg-white shadow-card", className)}>{children}</div>;
}

// ─── Doses ───────────────────────────────────────────────────────

export const DOSE_COPY: Record<string, { label: string; tone: "good" | "attention" | "critical" | "neutral" | "info" }> = {
  TAKEN: { label: "Taken", tone: "good" },
  SKIPPED: { label: "Skipped", tone: "neutral" },
  MISSED: { label: "Missed", tone: "critical" },
  DUE: { label: "Due now", tone: "attention" },
  UPCOMING: { label: "Later", tone: "info" },
};

export function DoseRow({
  slot,
  familyId,
  large,
  canEdit = true,
  onChanged,
}: {
  slot: DoseSlot;
  familyId: string;
  large?: boolean;
  canEdit?: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const copy = DOSE_COPY[slot.status] || { label: slot.status, tone: "neutral" as const };
  const done = slot.status === "TAKEN" || slot.status === "SKIPPED";

  const log = async (action: "TAKEN" | "SKIPPED") => {
    setBusy(action);
    try {
      await api(`/family/${familyId}/medications/${slot.medication_id}/log`, { method: "POST", json: { action, slot_time: slot.scheduled_time } });
      toast(action === "TAKEN" ? `${slot.medication_name} marked as taken. Your family can see it.` : `${slot.medication_name} skipped`);
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className={cx(
        "flex items-center gap-4 rounded-3xl border bg-white",
        large ? "p-5" : "p-4",
        slot.status === "DUE" ? "border-amber/40 shadow-card" : slot.status === "MISSED" ? "border-crimson/30" : "border-linen",
        done && "opacity-80",
      )}
    >
      <div className={cx("grid shrink-0 place-items-center rounded-2xl text-center font-bold", large ? "h-16 w-16 text-base" : "h-12 w-12 text-xs", done ? "bg-sage-soft text-sage" : "bg-terra-soft text-terra-deep")}>
        {done ? <Check className={large ? "h-7 w-7" : "h-5 w-5"} aria-hidden /> : hhmmLabel(slot.time_local).replace(" ", "\n")}
      </div>
      <div className="min-w-0 flex-1">
        <p className={cx("font-semibold text-ink", large ? "text-xl" : "text-base")}>{slot.medication_name}</p>
        <p className={cx("text-stone", large ? "text-base" : "text-sm")}>
          {slot.dosage} · {hhmmLabel(slot.time_local)}
          {slot.instructions ? ` · ${slot.instructions}` : ""}
        </p>
        <div className="mt-1.5 flex items-center gap-2">
          <Badge tone={copy.tone}>
            <Dot tone={copy.tone} /> {copy.label}
            {slot.actioned_at && slot.status === "TAKEN" ? ` at ${timeOf(slot.actioned_at)}` : ""}
          </Badge>
        </div>
      </div>
      {canEdit && !done && slot.status !== "UPCOMING" && (
        <div className="flex shrink-0 flex-col gap-2">
          <Button variant="success" size={large ? "lg" : "sm"} loading={busy === "TAKEN"} onClick={() => log("TAKEN")} aria-label={`Mark ${slot.medication_name} as taken`}>
            <Check className="h-5 w-5" aria-hidden /> {large ? "I took it" : "Taken"}
          </Button>
          {large && (
            <button className="text-sm font-semibold text-stone underline-offset-2 hover:underline" onClick={() => log("SKIPPED")} disabled={Boolean(busy)}>
              Skip this dose
            </button>
          )}
        </div>
      )}
      {canEdit && slot.status === "UPCOMING" && large && (
        <Button variant="secondary" size="md" loading={busy === "TAKEN"} onClick={() => log("TAKEN")}>
          Took it early
        </Button>
      )}
    </div>
  );
}

// ─── Voice note player (needs the auth header, so fetch → blob) ──

export function VoiceNote({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "playing" | "error">("idle");
  const audioRef = React.useRef<HTMLAudioElement>(null);

  const play = async () => {
    if (state === "playing") {
      audioRef.current?.pause();
      setState("idle");
      return;
    }
    try {
      let current = src;
      if (!current) {
        setState("loading");
        const res = await apiFetch(url);
        if (!res.ok) throw new Error("unavailable");
        current = URL.createObjectURL(await res.blob());
        setSrc(current);
      }
      if (audioRef.current) {
        audioRef.current.src = current;
        await audioRef.current.play();
        setState("playing");
      }
    } catch {
      setState("error");
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      <button onClick={play} className="inline-flex items-center gap-2 rounded-full bg-white/80 px-3 py-1.5 text-sm font-semibold text-ink shadow-sm" aria-label={state === "playing" ? "Pause voice note" : "Play voice note"}>
        {state === "playing" ? <Square className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
        {state === "loading" ? "Loading…" : state === "error" ? "Couldn't play" : "Voice note"}
      </button>
      <audio ref={audioRef} onEnded={() => setState("idle")} className="hidden" />
    </span>
  );
}

export function SeverityIcon({ severity }: { severity: string }) {
  if (severity === "CRITICAL") return <AlertTriangle className="h-4 w-4 text-crimson" aria-hidden />;
  return null;
}

export { whenLabel };
