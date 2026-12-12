"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Bell, Check, Mic, Moon, Pencil, Smartphone, Trash2, Volume2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { dayLabel, timeOf } from "@/lib/format";
import type { ReminderCategory, VoiceAlarmSettings, VoicePlan, VoiceProfile } from "@/lib/types";
import { Badge, Button, Card, cx, EmptyState, ErrorState, Field, inputClass, LoadingCard, Segmented, Sheet, Toggle, useToast } from "./ui";
import { CATEGORIES, CATEGORY_COPY, ClipPlay, playTone, ReminderPreview, speakWithPhone, VoiceModeBadge } from "./voice";

const TONES = [
  { value: "CHIME", label: "Chime" },
  { value: "BELL", label: "Bell" },
  { value: "SOFT", label: "Soft" },
] as const;

/**
 * Parent-facing Family Voice settings. Changes are saved to DOR and picked up by the phone app,
 * which schedules the actual alarms.
 */
export function FamilyVoiceSettings({
  familyId,
  profiles,
  settings,
  plan,
  loading,
  error,
  onReload,
}: {
  familyId: string;
  profiles: VoiceProfile[] | null;
  settings: VoiceAlarmSettings | null;
  plan: VoicePlan | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<VoiceAlarmSettings | null>(settings);
  const [saving, setSaving] = useState(false);
  const [renaming, setRenaming] = useState<VoiceProfile | null>(null);
  const [removing, setRemoving] = useState<VoiceProfile | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    queueMicrotask(() => setDraft(settings));
  }, [settings]);

  const voices = useMemo(() => (profiles || []).filter((p) => p.status === "ACTIVE"), [profiles]);
  const usable = voices.filter((p) => p.is_active);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(settings), [draft, settings]);

  if (loading && !settings) return <LoadingCard lines={6} />;
  if (error && !settings) return <ErrorState message={error} onRetry={onReload} />;
  if (!draft) return null;

  const set = <K extends keyof VoiceAlarmSettings>(key: K, value: VoiceAlarmSettings[K]) => setDraft({ ...draft, [key]: value });
  const setCategoryVoice = (c: ReminderCategory, id: string | null) => set("category_profiles", { ...draft.category_profiles, [c]: id });
  const setCategoryOn = (c: ReminderCategory, on: boolean) => set("category_enabled", { ...draft.category_enabled, [c]: on });

  const save = async () => {
    setSaving(true);
    try {
      const { user_id: _u, updated_at: _t, ...body } = draft;
      void _u;
      void _t;
      await api(`/family/${familyId}/voice/alarm-settings`, { method: "PUT", json: body });
      toast("Saved. Your phone will update its reminders.");
      onReload();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const toggleVoice = async (p: VoiceProfile) => {
    setBusy(p.id);
    try {
      await api(`/family/${familyId}/voice/profiles/${p.id}`, { method: "PATCH", json: { is_active: !p.is_active } });
      toast(p.is_active ? `${p.display_name}'s voice switched off` : `${p.display_name}'s voice switched on`);
      onReload();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setBusy("remove");
    try {
      await api(`/family/${familyId}/voice/profiles/${removing.id}`, { method: "DELETE" });
      toast(`${removing.display_name}'s voice and recordings were deleted`);
      setRemoving(null);
      onReload();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const nextItems = (plan?.items || []).filter((i) => !i.already_done).slice(0, 6);
  const sampleFor = (c: ReminderCategory) => (plan?.items || []).find((i) => i.category === c);

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden">
        <div className="bg-gradient-to-br from-terra-soft via-cream to-white px-6 py-7 sm:px-8">
          <p className="text-sm font-bold uppercase tracking-wider text-terra-deep">Family Voice Alarm</p>
          <h2 className="mt-1 font-display text-3xl font-semibold text-ink">Reminders in voices you know</h2>
          <p className="mt-2 max-w-2xl text-lg text-ink-soft">
            Your children record short phrases in their own voice. When it&apos;s time, your phone plays a gentle tone, then their voice. Details like medicine names are read by
            the phone&apos;s own voice.
          </p>
          <div className="mt-6 max-w-xl rounded-3xl bg-white/80 p-5">
            <Toggle large checked={draft.enabled} onChange={(v) => set("enabled", v)} label="Use family voices" description={draft.enabled ? "Familiar voices play with your reminders" : "Only the standard alarm will ring"} />
          </div>
        </div>
      </Card>

      <Card className="p-6 sm:p-8">
        <h3 className="font-display text-2xl font-semibold text-ink">Family voices</h3>
        <p className="mt-1 text-stone">Only each person can record their own voice, after agreeing to share it. You can switch a voice off or remove it any time.</p>
        {!voices.length ? (
          <div className="mt-5">
            <EmptyState icon={<Mic className="h-5 w-5" />} title="No family voices yet" body="Ask your children to open “Family Voice” in their DOR app and record a few phrases for you." />
          </div>
        ) : (
          <ul className="mt-5 grid gap-4 lg:grid-cols-2">
            {voices.map((p) => (
              <li key={p.id} className={cx("rounded-3xl border p-5", p.is_active ? "border-linen bg-white" : "border-dashed border-linen bg-cream/60")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-display text-xl font-semibold text-ink">{p.display_name}</p>
                    <p className="text-stone">
                      {p.relationship_label || "Family"} · calls you “{p.address_term || "—"}”
                    </p>
                  </div>
                  {p.is_active ? <Badge tone="good">On</Badge> : <Badge>Off</Badge>}
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {CATEGORIES.map((c) => (
                    <Badge key={c} tone={p.phrase_categories.includes(c) ? "brand" : "neutral"}>
                      {p.phrase_categories.includes(c) && <Check className="h-3 w-3" aria-hidden />} {CATEGORY_COPY[c].label}
                    </Badge>
                  ))}
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  {p.clips
                    .filter((c) => c.kind === "PHRASE" && c.audio_url)
                    .slice(0, 2)
                    .map((c) => (
                      <ClipPlay key={c.id} url={c.audio_url!} label={`Hear ${CATEGORY_COPY[c.phrase_key as ReminderCategory]?.label.split(" ")[0].toLowerCase() || "phrase"}`} />
                    ))}
                </div>
                <div className="mt-4 flex flex-wrap gap-2 border-t border-linen pt-4">
                  <Button size="sm" variant="secondary" loading={busy === p.id} onClick={() => toggleVoice(p)}>
                    {p.is_active ? "Switch off" : "Switch on"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRenaming(p)}>
                    <Pencil className="h-4 w-4" aria-hidden /> Rename
                  </Button>
                  <Button size="sm" variant="ghost" className="text-crimson hover:bg-crimson-soft" onClick={() => setRemoving(p)}>
                    <Trash2 className="h-4 w-4" aria-hidden /> Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-6 sm:p-8">
        <h3 className="font-display text-2xl font-semibold text-ink">Who reminds you of what</h3>
        <p className="mt-1 text-stone">Pick a voice for each kind of reminder. If that voice isn&apos;t available, your default voice — or the standard alarm — is used.</p>
        <ul className="mt-6 space-y-4">
          {CATEGORIES.map((c) => {
            const sample = sampleFor(c);
            return (
              <li key={c} className={cx("rounded-3xl border border-linen p-5", !draft.category_enabled[c] && "bg-cream/60")}>
                <Toggle large checked={draft.category_enabled[c]} onChange={(v) => setCategoryOn(c, v)} label={`${CATEGORY_COPY[c].emoji}  ${CATEGORY_COPY[c].label}`} description={`“${CATEGORY_COPY[c].example}”`} />
                {draft.category_enabled[c] && (
                  <div className="mt-4 flex flex-wrap items-end gap-3">
                    <Field label="Voice">
                      {(id) => (
                        <select id={id} className={cx(inputClass, "min-w-[16rem] text-base")} value={draft.category_profiles[c] || ""} onChange={(e) => setCategoryVoice(c, e.target.value || null)}>
                          <option value="">Default voice</option>
                          {usable.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.display_name}
                              {p.phrase_categories.includes(c) ? "" : " (no phrase yet)"}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                    {sample && !dirty ? (
                      <ReminderPreview item={sample} familyId={familyId} tone={draft.alarm_tone} large />
                    ) : (
                      <Button variant="soft" onClick={async () => { await playTone(draft.alarm_tone); await speakWithPhone(CATEGORY_COPY[c].example); }}>
                        <Volume2 className="h-4 w-4" aria-hidden /> Hear example
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <div className="mt-6 max-w-md">
          <Field label="Default voice" hint="Used when the chosen voice is off or hasn't recorded that phrase">
            {(id) => (
              <select id={id} className={cx(inputClass, "text-base")} value={draft.default_profile_id || ""} onChange={(e) => set("default_profile_id", e.target.value || null)}>
                <option value="">Standard alarm and phone voice</option>
                {usable.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.display_name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
      </Card>

      <Card className="p-6 sm:p-8">
        <h3 className="font-display text-2xl font-semibold text-ink">Alarm sound &amp; timing</h3>
        <div className="mt-6 grid gap-8 lg:grid-cols-2">
          <div className="space-y-6">
            <div>
              <p className="mb-2 font-semibold text-ink">Alarm tone</p>
              <div className="flex flex-wrap items-center gap-3">
                <Segmented large label="Alarm tone" value={draft.alarm_tone as "CHIME"} onChange={(v) => set("alarm_tone", v)} options={TONES.map((t) => ({ value: t.value as "CHIME", label: t.label }))} />
                <Button variant="ghost" onClick={() => playTone(draft.alarm_tone)}>
                  <Bell className="h-4 w-4" aria-hidden /> Play
                </Button>
              </div>
            </div>
            <Toggle large checked={draft.vibrate} onChange={(v) => set("vibrate", v)} label="Vibrate" description="Your phone also vibrates when a reminder rings" />
            <Toggle large checked={draft.escalate_to_family} onChange={(v) => set("escalate_to_family", v)} label="Tell my family if I don't respond" description="After the last repeat, your children get a gentle note to call you" />
          </div>
          <div className="space-y-6">
            <NumberChoice label="Snooze for" unit="minutes" value={draft.snooze_minutes} options={[5, 10, 15, 30]} onChange={(v) => set("snooze_minutes", v)} />
            <NumberChoice label="Ring again" unit="times" value={draft.repeat_count} options={[0, 1, 2, 3, 5]} onChange={(v) => set("repeat_count", v)} />
            <NumberChoice label="Every" unit="minutes" value={draft.repeat_interval_minutes} options={[2, 5, 10, 15]} onChange={(v) => set("repeat_interval_minutes", v)} />
          </div>
        </div>
        <div className="mt-8 rounded-3xl border border-linen p-5">
          <Toggle
            large
            checked={draft.quiet_hours_enabled}
            onChange={(v) => set("quiet_hours_enabled", v)}
            label="Quiet hours"
            description="Family and check-in reminders wait until quiet hours end. Medicine and appointment reminders still come — softly, once, without repeats."
          />
          {draft.quiet_hours_enabled && (
            <div className="mt-4 flex flex-wrap items-end gap-4">
              <Field label="From">{(id) => <input id={id} type="time" className={cx(inputClass, "w-40 text-base")} value={draft.quiet_start} onChange={(e) => set("quiet_start", e.target.value)} />}</Field>
              <Field label="Until">{(id) => <input id={id} type="time" className={cx(inputClass, "w-40 text-base")} value={draft.quiet_end} onChange={(e) => set("quiet_end", e.target.value)} />}</Field>
              <Moon className="mb-3 h-6 w-6 text-stone" aria-hidden />
            </div>
          )}
        </div>
      </Card>

      <div className={cx("sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-3xl border bg-white/95 px-5 py-4 shadow-lift backdrop-blur transition", dirty ? "border-terra/40" : "border-linen")}>
        <p className="flex items-center gap-2 text-ink-soft">
          <Smartphone className="h-5 w-5 text-stone" aria-hidden />
          {dirty ? "You have unsaved changes" : "Alarms ring from the DOR app on your phone, even without internet."}
        </p>
        <div className="flex gap-2">
          {dirty && (
            <Button variant="ghost" size="lg" onClick={() => setDraft(settings)}>
              Undo
            </Button>
          )}
          <Button size="lg" onClick={save} loading={saving} disabled={!dirty}>
            Save changes
          </Button>
        </div>
      </div>

      <Card className="p-6 sm:p-8">
        <h3 className="font-display text-2xl font-semibold text-ink">Coming up</h3>
        <p className="mt-1 text-stone">The next reminders your phone will ring, and whose voice you&apos;ll hear.</p>
        {!nextItems.length ? (
          <p className="mt-4 text-stone">No reminders in the next two days.</p>
        ) : (
          <ul className="mt-5 divide-y divide-linen">
            {nextItems.map((i) => (
              <li key={i.key} className="flex flex-wrap items-center gap-4 py-4">
                <span className="w-28 shrink-0">
                  <span className="block font-display text-xl font-semibold text-ink">{timeOf(i.due_at)}</span>
                  <span className="text-sm text-stone">{dayLabel(i.due_at)}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-semibold text-ink">{i.title}</span>
                  <span className="mt-1 inline-flex flex-wrap items-center gap-2">
                    <VoiceModeBadge item={i} />
                    {i.speech.mode === "FALLBACK" && i.speech.fallback_reason && <span className="text-sm text-stone">{i.speech.fallback_reason}</span>}
                  </span>
                </span>
                <ReminderPreview item={i} familyId={familyId} tone={plan?.settings.alarm_tone || "CHIME"} />
              </li>
            ))}
          </ul>
        )}
      </Card>

      {renaming && <RenameSheet familyId={familyId} profile={renaming} onClose={() => setRenaming(null)} onSaved={() => { setRenaming(null); onReload(); }} />}
      <Sheet
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        tone="critical"
        title={`Remove ${removing?.display_name}'s voice?`}
        description="Their recordings are deleted from DOR. They can add their voice again later if you'd like."
        footer={
          <>
            <Button variant="ghost" size="lg" onClick={() => setRemoving(null)}>
              Keep
            </Button>
            <Button variant="danger" size="lg" loading={busy === "remove"} onClick={remove}>
              Remove voice
            </Button>
          </>
        }
      >
        <p className="text-ink-soft">Reminders that used this voice will use your default voice or the standard alarm.</p>
      </Sheet>
    </div>
  );
}

function NumberChoice({ label, unit, value, options, onChange }: { label: string; unit: string; value: number; options: number[]; onChange: (v: number) => void }) {
  return (
    <div>
      <p className="mb-2 font-semibold text-ink">
        {label} <span className="font-normal text-stone">({unit})</span>
      </p>
      <Segmented large label={label} value={String(value)} onChange={(v) => onChange(Number(v))} options={options.map((o) => ({ value: String(o), label: o === 0 && unit === "times" ? "Never" : String(o) }))} />
    </div>
  );
}

function RenameSheet({ familyId, profile, onClose, onSaved }: { familyId: string; profile: VoiceProfile; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(profile.display_name);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (name.trim().length < 2) return;
    setBusy(true);
    try {
      await api(`/family/${familyId}/voice/profiles/${profile.id}`, { method: "PATCH", json: { display_name: name.trim() } });
      toast("Renamed");
      onSaved();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Rename voice"
      footer={
        <>
          <Button variant="ghost" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" onClick={save} loading={busy} disabled={name.trim().length < 2}>
            Save
          </Button>
        </>
      }
    >
      <Field label="Name you'll see">{(id) => <input id={id} className={cx(inputClass, "text-lg")} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
    </Sheet>
  );
}
