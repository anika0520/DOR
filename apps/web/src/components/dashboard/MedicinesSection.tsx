"use client";

import React, { useState } from "react";
import { FileText, Pencil, Pill, Plus, ShoppingBag } from "lucide-react";
import { DoseRow } from "@/components/dor/care";
import { Badge, Button, Card, cx, EmptyState, ErrorState, Field, inputClass, LoadingCard, PrivateState, SectionHeader, Segmented, Sheet, Stat, useToast } from "@/components/dor/ui";
import { api, errorMessage } from "@/lib/api";
import { hhmmLabel } from "@/lib/format";
import type { Adherence, DoseSlot, Medication, RefillPreview } from "@/lib/types";
import { useFamily, useFamilyResource } from "./context";

export function MedicinesSection() {
  const { familyId, refresh } = useFamily();
  const [days, setDays] = useState<"7" | "14" | "30">("7");
  const schedule = useFamilyResource<DoseSlot[]>("/medications/schedule");
  const meds = useFamilyResource<Medication[]>("/medications");
  const adherence = useFamilyResource<Adherence>(`/medications/adherence?days=${days}`);
  const [editing, setEditing] = useState<Medication | "new" | null>(null);
  const [refill, setRefill] = useState<string[] | null>(null);

  if (schedule.privacy || meds.privacy) {
    return (
      <Card className="p-6">
        <SectionHeader title="Medicines" />
        <PrivateState message={schedule.privacy || meds.privacy || ""} />
      </Card>
    );
  }

  const active = (meds.data || []).filter((m) => m.is_active);
  const paused = (meds.data || []).filter((m) => !m.is_active);
  const low = active.filter((m) => m.stock <= 10);

  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-[1fr_1.1fr]">
        <Card className="p-6">
          <SectionHeader title="Today's doses" subtitle="Live from the parent's phone and reminders" />
          {schedule.loading && !schedule.data ? (
            <LoadingCard lines={3} />
          ) : schedule.error && !schedule.data ? (
            <ErrorState message={schedule.error} onRetry={schedule.reload} />
          ) : !schedule.data?.length ? (
            <EmptyState icon={<Pill className="h-5 w-5" />} title="No doses scheduled today" />
          ) : (
            <div className="space-y-3">
              {schedule.data.map((slot) => (
                <DoseRow key={`${slot.medication_id}-${slot.scheduled_time}`} slot={slot} familyId={familyId} onChanged={refresh} />
              ))}
            </div>
          )}
        </Card>

        <Card className="p-6">
          <SectionHeader
            title="Adherence"
            subtitle="Doses taken out of doses due"
            action={<Segmented label="Range" value={days} onChange={setDays} options={[{ value: "7", label: "7 days" }, { value: "14", label: "14" }, { value: "30", label: "30" }]} />}
          />
          {adherence.data ? (
            <>
              <div className="mb-5 grid grid-cols-3 gap-3">
                <Stat
                  label="Overall"
                  value={adherence.data.overall_pct == null ? "—" : `${Math.round(adherence.data.overall_pct)}%`}
                  tone={adherence.data.overall_pct == null ? "neutral" : adherence.data.overall_pct >= 90 ? "good" : adherence.data.overall_pct >= 70 ? "attention" : "critical"}
                />
                <Stat label="Missed" value={adherence.data.missed} tone={adherence.data.missed ? "critical" : "good"} />
                <Stat label="Streak" value={`${adherence.data.streak_days}d`} hint="days fully on track" tone="brand" />
              </div>
              <AdherenceChart data={adherence.data} />
            </>
          ) : adherence.error ? (
            <ErrorState message={adherence.error} onRetry={adherence.reload} />
          ) : (
            <LoadingCard lines={4} />
          )}
        </Card>
      </div>

      <Card className="p-6">
        <SectionHeader
          title="Medicine list"
          subtitle={low.length ? `${low.length} running low — consider a refill` : "Stock, timings and instructions"}
          action={
            <div className="flex flex-wrap gap-2">
              {low.length > 0 && (
                <Button size="sm" variant="soft" onClick={() => setRefill(low.map((m) => m.id))}>
                  <ShoppingBag className="h-4 w-4" aria-hidden /> Order refill
                </Button>
              )}
              <Button size="sm" onClick={() => setEditing("new")}>
                <Plus className="h-4 w-4" aria-hidden /> Add medicine
              </Button>
            </div>
          }
        />
        {meds.loading && !meds.data ? (
          <LoadingCard lines={3} />
        ) : !active.length ? (
          <EmptyState icon={<Pill className="h-5 w-5" />} title="No medicines yet" body="Add one, or import from a prescription in Documents." />
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {[...active, ...paused].map((m) => (
              <li key={m.id} className={cx("flex items-start gap-3 rounded-3xl border border-linen p-4", !m.is_active && "opacity-60")}>
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-terra-soft text-terra-deep">
                  <Pill className="h-5 w-5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                    {m.name}
                    {!m.is_active ? <Badge>Paused</Badge> : m.stock <= 10 ? <Badge tone="attention">{m.stock} left</Badge> : <Badge tone="good">{m.stock} in stock</Badge>}
                  </p>
                  <p className="text-sm text-stone">
                    {m.dosage} · {m.schedule}
                    {m.reminder_times ? ` · ${m.reminder_times.split(",").map((t) => hhmmLabel(t.trim())).join(", ")}` : ""}
                  </p>
                  {m.instructions && <p className="mt-1 text-sm text-ink-soft">{m.instructions}</p>}
                </div>
                <Button variant="ghost" size="sm" onClick={() => setEditing(m)} aria-label={`Edit ${m.name}`}>
                  <Pencil className="h-4 w-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {refill && <RefillSheet ids={refill} onClose={() => setRefill(null)} onOrdered={() => { setRefill(null); refresh(); }} />}
      {editing && <MedicationSheet key={editing === "new" ? "new" : editing.id} med={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
    </div>
  );
}

function AdherenceChart({ data }: { data: Adherence }) {
  const max = Math.max(1, ...data.days.map((d) => d.total));
  return (
    <figure>
      <div className="flex h-40 items-end gap-1.5" role="img" aria-label={`Daily doses over ${data.days.length} days`}>
        {data.days.map((d) => {
          const pct = (n: number) => `${d.total ? (n / d.total) * 100 : 0}%`;
          return (
            <div key={d.date} className="flex h-full flex-1 flex-col justify-end" title={`${d.date}: ${d.taken} taken, ${d.missed} missed, ${d.skipped} skipped`}>
              <div className="flex flex-col-reverse overflow-hidden rounded-lg bg-sand/70" style={{ height: `${Math.max(4, (d.total / max) * 100)}%` }}>
                <span className="block bg-sage" style={{ height: pct(d.taken) }} />
                <span className="block bg-stone/50" style={{ height: pct(d.skipped) }} />
                <span className="block bg-crimson/80" style={{ height: pct(d.missed) }} />
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex justify-between text-[0.7rem] text-stone">
        <span>{data.days[0] ? new Date(data.days[0].date).toLocaleDateString([], { day: "numeric", month: "short" }) : ""}</span>
        <span>Today</span>
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-4 text-xs text-ink-soft">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-sage" />Taken</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-crimson/80" />Missed</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-stone/50" />Skipped</span>
      </figcaption>
    </figure>
  );
}

function MedicationSheet({ med, onClose, onSaved }: { med: Medication | null; onClose: () => void; onSaved: () => void }) {
  const { familyId } = useFamily();
  const toast = useToast();
  const [form, setForm] = useState({
    name: med?.name || "",
    dosage: med?.dosage || "1 tablet",
    schedule: med?.schedule || "",
    reminder_times: med?.reminder_times || "",
    stock: String(med?.stock ?? 30),
    instructions: med?.instructions || "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const save = async () => {
    if (form.name.trim().length < 2) return setError("Medicine name is required.");
    if (form.schedule.trim().length < 2) return setError("Describe when it's taken, e.g. “Morning, after breakfast”.");
    if (form.reminder_times && !/^\s*([01]?\d|2[0-3]):[0-5]\d(\s*,\s*([01]?\d|2[0-3]):[0-5]\d)*\s*$/.test(form.reminder_times))
      return setError("Reminder times look like 08:00, 21:00.");
    const stock = Number(form.stock);
    if (!Number.isInteger(stock) || stock < 0) return setError("Stock must be a whole number.");
    setError(null);
    setBusy("save");
    const body = { ...form, stock, reminder_times: form.reminder_times.trim() || null, instructions: form.instructions.trim() || null };
    try {
      if (med) await api(`/family/${familyId}/medications/${med.id}`, { method: "PATCH", json: body });
      else await api(`/family/${familyId}/medications`, { method: "POST", json: body });
      toast(med ? "Medicine updated" : "Medicine added — reminders are scheduled");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const toggleActive = async () => {
    if (!med) return;
    setBusy("pause");
    try {
      await api(`/family/${familyId}/medications/${med.id}`, { method: "PATCH", json: { is_active: !med.is_active } });
      toast(med.is_active ? "Medicine paused — no more reminders" : "Medicine resumed");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <Sheet
      open
      onClose={onClose}
      title={med ? `Edit ${med.name}` : "Add a medicine"}
      footer={
        <>
          {med && (
            <Button variant="ghost" className="mr-auto" loading={busy === "pause"} onClick={toggleActive}>
              {med.is_active ? "Pause medicine" : "Resume medicine"}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy === "save"}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Medicine">{(id) => <input id={id} className={inputClass} value={form.name} onChange={set("name")} placeholder="Amlodipine 5mg" />}</Field>
        <Field label="Dose">{(id) => <input id={id} className={inputClass} value={form.dosage} onChange={set("dosage")} />}</Field>
        <Field label="When" hint="e.g. Morning, after breakfast">{(id) => <input id={id} className={inputClass} value={form.schedule} onChange={set("schedule")} />}</Field>
        <Field label="Reminder times" hint="24h, comma separated: 08:00, 21:00">{(id) => <input id={id} className={inputClass} value={form.reminder_times} onChange={set("reminder_times")} />}</Field>
        <Field label="Tablets in stock">{(id) => <input id={id} inputMode="numeric" className={inputClass} value={form.stock} onChange={set("stock")} />}</Field>
        <Field label="Instructions">{(id) => <input id={id} className={inputClass} value={form.instructions} onChange={set("instructions")} placeholder="After food" />}</Field>
      </div>
      {error && <div className="mt-4"><ErrorState message={error} compact /></div>}
    </Sheet>
  );
}

/** One-tap refill: the order is pre-filled with exact names, dosage, a month's quantity and the prescription on file. */
function RefillSheet({ ids, onClose, onOrdered }: { ids: string[]; onClose: () => void; onOrdered: () => void }) {
  const { familyId } = useFamily();
  const toast = useToast();
  const preview = useFamilyResource<RefillPreview>(`/refill/preview?medication_ids=${ids.join(",")}`);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = preview.data?.items || [];

  const order = async () => {
    setBusy(true);
    setError(null);
    try {
      const quantities = Object.fromEntries(items.map((i) => [i.medication_id, Number(qty[i.medication_id] ?? i.quantity) || i.quantity]));
      await api(`/family/${familyId}/refill-orders`, {
        method: "POST",
        json: { medication_ids: items.map((i) => i.medication_id), quantities, document_id: preview.data?.prescription?.document_id || null },
      });
      toast("Refill ordered — it's in Home help, ready to assign to your pharmacy");
      onOrdered();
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
      title="Order a refill"
      description="Check the order, then confirm. Your pharmacy gets the exact medicines and the prescription."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={order} loading={busy} disabled={!items.length}>
            <ShoppingBag className="h-4 w-4" aria-hidden /> Confirm order
          </Button>
        </>
      }
    >
      {preview.loading && !preview.data ? (
        <LoadingCard lines={3} />
      ) : preview.error || preview.privacy ? (
        <ErrorState message={preview.error || preview.privacy || ""} compact />
      ) : (
        <div className="space-y-4">
          <ul className="divide-y divide-linen rounded-2xl border border-linen">
            {items.map((i) => (
              <li key={i.medication_id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink">{i.name}</p>
                  <p className="text-sm text-stone">
                    {i.dosage} · {i.schedule} · {i.stock} left
                  </p>
                </div>
                <label className="flex items-center gap-2 text-sm text-stone">
                  Qty
                  <input
                    inputMode="numeric"
                    className={cx(inputClass, "h-10 w-20 text-center")}
                    value={qty[i.medication_id] ?? String(i.quantity)}
                    onChange={(e) => setQty((q) => ({ ...q, [i.medication_id]: e.target.value.replace(/\D/g, "") }))}
                    aria-label={`Quantity of ${i.name}`}
                  />
                </label>
              </li>
            ))}
          </ul>
          <p className="flex items-center gap-2 rounded-2xl bg-cream px-4 py-3 text-sm text-ink-soft">
            <FileText className="h-4 w-4 shrink-0" aria-hidden />
            {preview.data?.prescription
              ? `Prescription attached: ${preview.data.prescription.title}`
              : preview.data?.prescription_on_file
                ? "A prescription is on file and will be attached (you can't view it because document sharing is paused)."
                : "No prescription on file. Some medicines may need one: upload it in Documents first."}
          </p>
          {error && <ErrorState message={error} compact />}
        </div>
      )}
    </Sheet>
  );
}
