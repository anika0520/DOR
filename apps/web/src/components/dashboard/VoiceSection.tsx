"use client";

import React, { useState } from "react";
import { BellRing, CalendarClock, Plus, Trash2 } from "lucide-react";
import { CATEGORY_COPY, VoiceStudio } from "@/components/dor/voice";
import { Badge, Button, Card, EmptyState, ErrorState, Field, inputClass, LoadingCard, SectionHeader, Segmented, Sheet, useToast } from "@/components/dor/ui";
import { api, errorMessage } from "@/lib/api";
import { ago, defaultLocalInput, whenLabel } from "@/lib/format";
import type { FamilyReminder, VoiceAlarmEvent, VoiceCapabilities, VoiceProfile } from "@/lib/types";
import { useFamily, useFamilyResource, useMemberNames } from "./context";

const ACTION_COPY: Record<string, { label: string; tone: "good" | "attention" | "critical" | "neutral" | "info" }> = {
  COMPLETED: { label: "Done", tone: "good" },
  DISMISSED: { label: "Dismissed", tone: "neutral" },
  SNOOZED: { label: "Snoozed", tone: "info" },
  FIRED: { label: "Rang", tone: "neutral" },
  ESCALATED: { label: "No response", tone: "critical" },
  FALLBACK_USED: { label: "Standard alarm used", tone: "attention" },
};

export function VoiceSection() {
  const { familyId, refresh, user } = useFamily();
  const toast = useToast();
  const profiles = useFamilyResource<VoiceProfile[]>("/voice/profiles");
  const caps = useFamilyResource<VoiceCapabilities>("/voice/capabilities");
  const reminders = useFamilyResource<FamilyReminder[]>("/reminders");
  const activity = useFamilyResource<VoiceAlarmEvent[]>("/voice/alarm-events?limit=20");
  const names = useMemberNames();
  const [newOpen, setNewOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const remove = async (r: FamilyReminder) => {
    setBusy(r.id);
    try {
      await api(`/family/${familyId}/reminders/${r.id}`, { method: "DELETE" });
      toast("Reminder removed");
      refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {profiles.loading && !profiles.data ? (
        <LoadingCard lines={5} />
      ) : profiles.error && !profiles.data ? (
        <ErrorState message={profiles.error} onRetry={profiles.reload} />
      ) : (
        <VoiceStudio familyId={familyId} profiles={profiles.data || []} caps={caps.data} onChanged={() => { void profiles.reload(); refresh(); }} />
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-6">
          <SectionHeader
            title="Family reminders"
            subtitle="Everyday nudges that ring on the parent's phone in a familiar voice"
            action={
              <Button size="sm" onClick={() => setNewOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden /> Add
              </Button>
            }
          />
          {reminders.loading && !reminders.data ? (
            <LoadingCard lines={2} />
          ) : !reminders.data?.length ? (
            <EmptyState icon={<CalendarClock className="h-5 w-5" />} title="No reminders" body="For example: “Call Uncle Prakash for his birthday” or a daily evening walk." />
          ) : (
            <ul className="divide-y divide-linen">
              {reminders.data.map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-terra-soft text-lg" aria-hidden>
                    {CATEGORY_COPY.FAMILY_REMINDER.emoji}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">{r.title}</span>
                    <span className="text-sm text-stone">
                      {whenLabel(r.due_at)}
                      {r.repeat !== "NONE" ? ` · repeats ${r.repeat.toLowerCase()}` : ""}
                      {r.created_by && names[r.created_by] ? ` · by ${names[r.created_by].split(" ")[0]}` : ""}
                    </span>
                  </span>
                  {(r.created_by === user.user_id) && (
                    <Button variant="ghost" size="sm" loading={busy === r.id} onClick={() => remove(r)} aria-label={`Remove ${r.title}`}>
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-6">
          <SectionHeader title="Recent alarms" subtitle="How reminders went on the parent's phone" action={<BellRing className="h-5 w-5 text-terra" aria-hidden />} />
          {!activity.data?.length ? (
            <p className="text-sm text-stone">Nothing yet. Activity appears once the DOR phone app rings a reminder.</p>
          ) : (
            <ul className="divide-y divide-linen">
              {activity.data.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span>
                    <span className="block text-sm font-semibold text-ink">{CATEGORY_COPY[e.category]?.label || e.category}</span>
                    <span className="text-xs text-stone">{ago(e.occurred_at)}{e.detail ? ` · ${e.detail}` : ""}</span>
                  </span>
                  <Badge tone={ACTION_COPY[e.action]?.tone}>{ACTION_COPY[e.action]?.label || e.action}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {newOpen && <ReminderSheet onClose={() => setNewOpen(false)} onSaved={() => { setNewOpen(false); refresh(); }} />}
    </div>
  );
}

function ReminderSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { familyId } = useFamily();
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState(() => defaultLocalInput(3));
  const [repeat, setRepeat] = useState<"NONE" | "DAILY" | "WEEKLY">("NONE");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (title.trim().length < 2) return setError("What should we remind them about?");
    const due = new Date(when);
    if (Number.isNaN(due.getTime())) return setError("Pick a date and time.");
    if (repeat === "NONE" && due < new Date()) return setError("Pick a time in the future.");
    setBusy(true);
    setError(null);
    try {
      await api(`/family/${familyId}/reminders`, { method: "POST", json: { title: title.trim(), note: note.trim() || null, due_at: due.toISOString(), repeat } });
      toast("Reminder set — it will ring on their phone");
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
      title="New family reminder"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Set reminder
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Reminder">{(id) => <input id={id} className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Call Uncle Prakash to wish him happy birthday" />}</Field>
        <Field label="Note (optional)">{(id) => <input id={id} className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        <Field label="When">{(id) => <input id={id} type="datetime-local" className={inputClass} value={when} onChange={(e) => setWhen(e.target.value)} />}</Field>
        <div>
          <p className="mb-2 text-sm font-semibold text-ink">Repeat</p>
          <Segmented label="Repeat" value={repeat} onChange={setRepeat} options={[{ value: "NONE", label: "Once" }, { value: "DAILY", label: "Every day" }, { value: "WEEKLY", label: "Every week" }]} />
        </div>
        {error && <ErrorState message={error} compact />}
      </div>
    </Sheet>
  );
}
