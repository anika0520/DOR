"use client";

import React, { useState } from "react";
import { CalendarDays, Car, Plus } from "lucide-react";
import { Badge, Button, Card, EmptyState, ErrorState, Field, inputClass, LoadingCard, PrivateState, SectionHeader, Sheet, useToast } from "@/components/dor/ui";
import { api, errorMessage } from "@/lib/api";
import { defaultLocalInput, toLocalInput, whenLabel } from "@/lib/format";
import type { Appointment } from "@/lib/types";
import { useFamily, useFamilyResource } from "./context";

const STATUS: Record<string, { label: string; tone: "info" | "good" | "neutral" | "attention" | "brand" }> = {
  UPCOMING: { label: "Upcoming", tone: "info" },
  CONFIRMED: { label: "Confirmed", tone: "good" },
  IN_PROGRESS: { label: "At the clinic", tone: "brand" },
  COMPLETED: { label: "Completed", tone: "neutral" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

type SheetState = { kind: "new" } | { kind: "edit"; appt: Appointment } | { kind: "done"; appt: Appointment } | { kind: "follow"; appt: Appointment } | null;

export function AppointmentsSection() {
  const { familyId, refresh } = useFamily();
  const toast = useToast();
  const appts = useFamilyResource<Appointment[]>("/appointments");
  const [sheet, setSheet] = useState<SheetState>(null);
  const [busy, setBusy] = useState<string | null>(null);

  if (appts.privacy) {
    return (
      <Card className="p-6">
        <SectionHeader title="Appointments" />
        <PrivateState message={appts.privacy} />
      </Card>
    );
  }

  const list = appts.data || [];
  const open = list.filter((a) => ["UPCOMING", "CONFIRMED", "IN_PROGRESS"].includes(a.status));
  const past = list.filter((a) => !open.includes(a)).reverse();

  const setStatus = async (a: Appointment, status: string, outcome?: string) => {
    setBusy(`${a.id}:${status}`);
    try {
      await api(`/family/${familyId}/appointments/${a.id}/status`, { method: "PATCH", json: { status, outcome_notes: outcome || undefined } });
      toast(status === "CONFIRMED" ? "Appointment confirmed" : status === "CANCELLED" ? "Appointment cancelled" : "Visit recorded");
      setSheet(null);
      refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <SectionHeader
          title="Appointments & follow-ups"
          subtitle="Reminders reach the parent two hours before each visit"
          action={
            <Button size="sm" onClick={() => setSheet({ kind: "new" })}>
              <Plus className="h-4 w-4" aria-hidden /> Add appointment
            </Button>
          }
        />
        {appts.loading && !appts.data ? (
          <LoadingCard lines={3} />
        ) : appts.error && !appts.data ? (
          <ErrorState message={appts.error} onRetry={appts.reload} />
        ) : !open.length ? (
          <EmptyState icon={<CalendarDays className="h-5 w-5" />} title="No upcoming visits" body="Add a doctor's appointment to send reminders and arrange a ride." />
        ) : (
          <ul className="space-y-3">
            {open.map((a) => (
              <li key={a.id} className="rounded-3xl border border-linen p-4">
                <div className="flex flex-wrap items-start gap-4">
                  <div className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-sky-soft text-center text-sky">
                    <span className="text-xs font-bold uppercase">{new Date(a.date).toLocaleDateString([], { month: "short" })}</span>
                    <span className="-mt-1 font-display text-xl font-semibold">{new Date(a.date).getDate()}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                      {a.doctor_name} <Badge tone={STATUS[a.status]?.tone}>{STATUS[a.status]?.label || a.status}</Badge>
                      {a.follow_up_of_id && <Badge tone="brand">Follow-up</Badge>}
                    </p>
                    <p className="text-sm text-stone">
                      {[a.specialty, whenLabel(a.date), a.location].filter(Boolean).join(" · ")}
                    </p>
                    {a.notes && <p className="mt-1 text-sm text-ink-soft">{a.notes}</p>}
                    {a.transport_required && (
                      <p className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-sky">
                        <Car className="h-4 w-4" aria-hidden /> Ride requested in Home help
                      </p>
                    )}
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  {a.status === "UPCOMING" && (
                    <Button size="sm" variant="secondary" loading={busy === `${a.id}:CONFIRMED`} onClick={() => setStatus(a, "CONFIRMED")}>
                      Confirm with clinic
                    </Button>
                  )}
                  <Button size="sm" variant="success" onClick={() => setSheet({ kind: "done", appt: a })}>
                    Visit done
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setSheet({ kind: "edit", appt: a })}>
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" loading={busy === `${a.id}:CANCELLED`} onClick={() => setStatus(a, "CANCELLED")}>
                    Cancel visit
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {past.length > 0 && (
        <Card className="p-6">
          <SectionHeader title="Past visits" />
          <ul className="divide-y divide-linen">
            {past.slice(0, 12).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="min-w-0">
                  <span className="block font-semibold text-ink">
                    {a.doctor_name} <Badge tone={STATUS[a.status]?.tone}>{STATUS[a.status]?.label}</Badge>
                  </span>
                  <span className="text-sm text-stone">
                    {whenLabel(a.date)}
                    {a.outcome_notes ? ` · ${a.outcome_notes}` : ""}
                  </span>
                </span>
                {a.status === "COMPLETED" && (
                  <Button size="sm" variant="soft" onClick={() => setSheet({ kind: "follow", appt: a })}>
                    Schedule follow-up
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {sheet?.kind === "new" || sheet?.kind === "edit" ? (
        <AppointmentSheet appt={sheet.kind === "edit" ? sheet.appt : null} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); refresh(); }} />
      ) : null}
      {sheet?.kind === "done" && <OutcomeSheet appt={sheet.appt} busy={busy === `${sheet.appt.id}:COMPLETED`} onClose={() => setSheet(null)} onSave={(notes) => setStatus(sheet.appt, "COMPLETED", notes)} />}
      {sheet?.kind === "follow" && <FollowUpSheet appt={sheet.appt} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); refresh(); }} />}
    </div>
  );
}

function AppointmentSheet({ appt, onClose, onSaved }: { appt: Appointment | null; onClose: () => void; onSaved: () => void }) {
  const { familyId } = useFamily();
  const toast = useToast();
  const [form, setForm] = useState(() => ({
    doctor_name: appt?.doctor_name || "",
    specialty: appt?.specialty || "",
    date: appt ? toLocalInput(new Date(appt.date)) : defaultLocalInput(24, 11),
    location: appt?.location || "",
    notes: appt?.notes || "",
    transport_required: appt?.transport_required || false,
  }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (form.doctor_name.trim().length < 2) return setError("Doctor's name is required.");
    const when = new Date(form.date);
    if (Number.isNaN(when.getTime())) return setError("Pick a date and time.");
    if (!appt && when < new Date()) return setError("Pick a time in the future.");
    setBusy(true);
    setError(null);
    const body = { ...form, date: when.toISOString(), specialty: form.specialty || null, location: form.location || null, notes: form.notes || null };
    try {
      if (appt) await api(`/family/${familyId}/appointments/${appt.id}`, { method: "PATCH", json: body });
      else await api(`/family/${familyId}/appointments`, { method: "POST", json: body });
      toast(appt ? "Appointment updated" : form.transport_required ? "Appointment added and a ride request created" : "Appointment added");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={appt ? "Edit appointment" : "New appointment"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Doctor">{(id) => <input id={id} className={inputClass} value={form.doctor_name} onChange={(e) => setForm({ ...form, doctor_name: e.target.value })} placeholder="Dr. R.K. Gupta" />}</Field>
        <Field label="Specialty">{(id) => <input id={id} className={inputClass} value={form.specialty} onChange={(e) => setForm({ ...form, specialty: e.target.value })} placeholder="Cardiologist" />}</Field>
        <Field label="Date & time">{(id) => <input id={id} type="datetime-local" className={inputClass} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />}</Field>
        <Field label="Where">{(id) => <input id={id} className={inputClass} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Apollo Hospitals" />}</Field>
        <div className="sm:col-span-2">
          <Field label="Notes">{(id) => <textarea id={id} rows={2} className={inputClass} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />}</Field>
        </div>
        <label className="flex items-center gap-3 sm:col-span-2">
          <input type="checkbox" className="h-5 w-5 accent-[#c4553b]" checked={form.transport_required} onChange={(e) => setForm({ ...form, transport_required: e.target.checked })} />
          <span className="text-sm font-medium text-ink">Needs a ride — create a transport request</span>
        </label>
      </div>
      {error && <div className="mt-4"><ErrorState message={error} compact /></div>}
    </Sheet>
  );
}

function OutcomeSheet({ appt, busy, onClose, onSave }: { appt: Appointment; busy: boolean; onClose: () => void; onSave: (notes: string) => void }) {
  const [notes, setNotes] = useState("");
  return (
    <Sheet
      open
      onClose={onClose}
      title={`How did the visit with ${appt.doctor_name} go?`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="success" loading={busy} onClick={() => onSave(notes)}>
            Mark visit done
          </Button>
        </>
      }
    >
      <Field label="What the doctor said (optional)">{(id) => <textarea id={id} rows={3} className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="BP stable. Continue medicines. Review in 3 months." />}</Field>
    </Sheet>
  );
}

function FollowUpSheet({ appt, onClose, onSaved }: { appt: Appointment; onClose: () => void; onSaved: () => void }) {
  const { familyId } = useFamily();
  const toast = useToast();
  const [date, setDate] = useState(() => defaultLocalInput(30 * 24, 11));
  const [ride, setRide] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    // A cleared datetime field gives "" → Invalid Date, and toISOString() would throw a RangeError.
    const when = new Date(date);
    if (!date || Number.isNaN(when.getTime())) return setError("Pick a date and time for the follow-up.");
    if (when < new Date()) return setError("Pick a time in the future.");
    setError(null);
    setBusy(true);
    try {
      await api(`/family/${familyId}/appointments/${appt.id}/follow-up`, { method: "POST", json: { date: when.toISOString(), transport_required: ride } });
      toast("Follow-up scheduled");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Follow-up with ${appt.doctor_name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Schedule
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Date & time">{(id) => <input id={id} type="datetime-local" className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        <label className="flex items-center gap-3">
          <input type="checkbox" className="h-5 w-5 accent-[#c4553b]" checked={ride} onChange={(e) => setRide(e.target.checked)} />
          <span className="text-sm font-medium text-ink">Needs a ride</span>
        </label>
        {error && <ErrorState message={error} compact />}
      </div>
    </Sheet>
  );
}
