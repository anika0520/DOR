"use client";

import React, { useState } from "react";
import { CalendarDays, ChevronRight, Contrast, HandHelping, Heart, HeartPulse, Languages, Lock, MapPin, Mic, PauseCircle, Pill, PlayCircle, ShieldAlert, Smile, Type, Volume2 } from "lucide-react";
import { AskDor } from "@/components/dor/AskDor";
import { DoseRow, RequestCard, SosIncident, Story } from "@/components/dor/care";
import { BillsForParent, WhosComing } from "@/components/dor/help-cards";
import { FamilyMessages } from "@/components/dor/messages";
import { VitalsLogger, VitalsTable } from "@/components/dor/wellbeing";
import { Avatar, Badge, Button, CallLink, Card, cx, EmptyState, ErrorState, Field, inputClass, LoadingCard, Sheet, Toggle, useToast } from "@/components/dor/ui";
import { FamilyVoiceSettings } from "@/components/dor/voice-settings";
import { useFamily, useFamilyResource } from "@/components/dashboard/context";
import { api, errorMessage } from "@/lib/api";
import { ago, firstName, hhmmLabel, MODULE_LABEL, SERVICE_EMOJI, SERVICE_LABEL, whenLabel } from "@/lib/format";
import { LANGUAGES } from "@/lib/i18n";
import type { AccessLogEntry, Appointment, DoseSlot, HelpersToday, LocationInfo, Message, PrivacyMatrix, Pulse, ServiceRequest, SosAlert, Vital, VoiceAlarmSettings, VoicePlan, VoiceProfile } from "@/lib/types";
import type { ParentTab } from "./ParentApp";
import { SCALE_MAX, SCALE_MIN, usePrefs } from "./prefs";

function Title({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="font-display text-4xl font-semibold tracking-tight text-ink">{children}</h1>
      {sub && <p className="mt-2 text-lg text-stone">{sub}</p>}
    </div>
  );
}

// ─── Home ────────────────────────────────────────────────────────

const MOODS = [
  { key: "GREAT", label: "Great", emoji: "😄" },
  { key: "GOOD", label: "Good", emoji: "🙂" },
  { key: "OKAY", label: "Okay", emoji: "😐" },
  { key: "UNWELL", label: "Not well", emoji: "🤒" },
] as const;

export function HomeSection({ go, openSos }: { go: (t: ParentTab) => void; openSos: () => void }) {
  const { familyId, user, refresh } = useFamily();
  const toast = useToast();
  const { t, lang } = usePrefs();
  const pulse = useFamilyResource<Pulse>("/pulse");
  const helpers = useFamilyResource<HelpersToday>("/helpers/today");
  const sos = useFamilyResource<SosAlert[]>("/sos/active");
  const doses = useFamilyResource<DoseSlot[]>("/medications/schedule");
  const messages = useFamilyResource<Message[]>("/messages?limit=20");
  const appts = useFamilyResource<Appointment[]>("/appointments");
  const [checking, setChecking] = useState<string | null>(null);

  const mine = (sos.data || []).filter((a) => a.triggered_by === user.user_id);
  const due = (doses.data || []).filter((d) => d.status === "DUE" || d.status === "MISSED");
  const later = (doses.data || []).filter((d) => d.status === "UPCOMING");
  const fromFamily = (messages.data || []).filter((m) => m.sender_id !== user.user_id).slice(-3).reverse();
  const nextVisit = (appts.data || []).find((a) => ["UPCOMING", "CONFIRMED"].includes(a.status) && new Date(a.date) > new Date());
  const checkedToday = pulse.data?.last_check_in?.today;

  const checkIn = async (mood: string) => {
    setChecking(mood);
    try {
      await api(`/family/${familyId}/checkins`, { method: "POST", json: { mood } });
      toast(mood === "UNWELL" ? "Your family has been told you're not feeling well." : "Thank you! Your family can see you're okay.");
      refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setChecking(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-lg text-stone">{new Date().toLocaleDateString(lang === "en" ? [] : [`${lang}-IN`, "en-IN"], { weekday: "long", day: "numeric", month: "long" })}</p>
        <h1 className="font-display text-4xl font-semibold tracking-tight text-ink sm:text-5xl">{pulse.data?.greeting || `Namaste, ${firstName(user.name)} ji`}</h1>
      </div>

      {mine.map((a) => (
        <SosIncident key={a.id} alert={a} familyId={familyId} viewer="parent" onChanged={refresh} />
      ))}

      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <Card className="p-6 sm:p-7">
          <h2 className="font-display text-2xl font-semibold text-ink">{checkedToday ? t("home.checkedIn") : t("home.howFeeling")}</h2>
          <p className="mt-1 text-lg text-stone">{checkedToday ? `${pulse.data?.last_check_in?.title} · ${ago(pulse.data!.last_check_in!.at)}` : t("home.oneTap")}</p>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {MOODS.map((m) => (
              <button
                key={m.key}
                onClick={() => checkIn(m.key)}
                disabled={Boolean(checking)}
                className={cx(
                  "flex flex-col items-center gap-1 rounded-3xl border-2 px-3 py-4 text-lg font-semibold transition disabled:opacity-60",
                  m.key === "UNWELL" ? "border-amber/30 hover:bg-amber-soft" : "border-linen hover:border-sage/50 hover:bg-sage-soft",
                )}
                aria-label={t(`mood.${m.key}`)}
              >
                <span className="text-3xl" aria-hidden>
                  {checking === m.key ? "…" : m.emoji}
                </span>
                {t(`mood.${m.key}`)}
              </button>
            ))}
          </div>
        </Card>
        <Card className="flex flex-col justify-between overflow-hidden bg-crimson-soft/40 p-6 sm:p-7">
          <div>
            <h2 className="font-display text-2xl font-semibold text-ink">{t("home.needHelp")}</h2>
            <p className="mt-1 text-lg text-ink-soft">{t("home.needHelpBody")}</p>
          </div>
          <Button variant="danger" size="xl" className="mt-5 w-full" onClick={openSos}>
            <ShieldAlert className="h-7 w-7" aria-hidden /> {t("home.pressSos")}
          </Button>
          <CallLink phone="112" showNumber={false} className="mt-3 text-center text-base font-semibold text-crimson underline-offset-4 hover:underline">
            {t("home.call112")}
          </CallLink>
        </Card>
      </div>

      {(helpers.data?.coming.length || 0) > 0 && <WhosComing familyId={familyId} data={helpers.data} t={t} onChanged={() => { void helpers.reload(); refresh(); }} />}

      <Card className="p-6 sm:p-7">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-display text-2xl font-semibold text-ink">{t("home.todaysMeds")}</h2>
          <Button variant="ghost" onClick={() => go("medicines")}>
            {t("home.all")} <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
        </div>
        {doses.privacy ? null : doses.loading && !doses.data ? (
          <LoadingCard lines={2} />
        ) : due.length ? (
          <div className="space-y-3">
            {due.map((d) => (
              <DoseRow key={`${d.medication_id}-${d.scheduled_time}`} slot={d} familyId={familyId} large onChanged={refresh} />
            ))}
          </div>
        ) : (
          <p className="flex items-center gap-3 rounded-3xl bg-sage-soft px-5 py-4 text-lg font-semibold text-sage">
            <Pill className="h-6 w-6" aria-hidden />
            {later.length ? t("home.nextDose", { name: later[0].medication_name, time: hhmmLabel(later[0].time_local) }) : t("home.allDone")}
          </p>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-6 sm:p-7">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-2xl font-semibold text-ink">{t("home.fromFamily")}</h2>
            <Button variant="ghost" onClick={() => go("family")}>
              {t("home.reply")} <ChevronRight className="h-4 w-4" aria-hidden />
            </Button>
          </div>
          {fromFamily.length ? (
            <ul className="space-y-3">
              {fromFamily.map((m) => (
                <li key={m.id} className={cx("rounded-3xl px-5 py-4", m.message_type === "PRESENCE" ? "bg-terra-soft" : "bg-sand")}>
                  <p className="text-sm font-semibold text-stone">
                    {firstName(m.sender_name)} · {ago(m.created_at)}
                  </p>
                  <p className="mt-1 text-xl text-ink">
                    {m.message_type === "PRESENCE" && <Heart className="mr-2 inline h-5 w-5 text-terra" aria-hidden />}
                    {m.content || (m.message_type === "AUDIO" ? "Sent you a voice note" : "")}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-lg text-stone">{t("home.noMessages")}</p>
          )}
        </Card>
        <Card className="p-6 sm:p-7">
          <h2 className="font-display text-2xl font-semibold text-ink">{t("home.comingUp")}</h2>
          {nextVisit ? (
            <div className="mt-4 flex items-center gap-4">
              <span className="grid h-14 w-14 place-items-center rounded-2xl bg-sky-soft text-sky">
                <CalendarDays className="h-7 w-7" aria-hidden />
              </span>
              <span>
                <span className="block text-xl font-semibold text-ink">{nextVisit.doctor_name}</span>
                <span className="text-lg text-stone">{whenLabel(nextVisit.date)}</span>
              </span>
            </div>
          ) : (
            <p className="mt-3 text-lg text-stone">{t("home.noVisits")}</p>
          )}
          {pulse.data?.story?.length ? (
            <div className="mt-5 border-t border-linen pt-3">
              <Story items={pulse.data.story.filter((s) => s.kind !== "SOS").slice(0, 3)} large />
            </div>
          ) : null}
        </Card>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { key: "help" as const, icon: HandHelping, title: t("home.askHelp"), body: t("home.askHelpBody") },
          { key: "health" as const, icon: HeartPulse, title: t("nav.health"), body: t("home.healthBody") },
          { key: "voice" as const, icon: Mic, title: t("nav.voice"), body: t("home.voiceBody") },
          { key: "privacy" as const, icon: Lock, title: t("nav.privacy"), body: t("home.privacyBody") },
        ].map((c) => (
          <button key={c.key} onClick={() => go(c.key)} className="flex items-center gap-4 rounded-3xl border border-linen bg-white p-5 text-left shadow-card transition hover:-translate-y-0.5 hover:shadow-lift">
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-terra-soft text-terra-deep">
              <c.icon className="h-7 w-7" aria-hidden />
            </span>
            <span>
              <span className="block text-xl font-semibold text-ink">{c.title}</span>
              <span className="text-base text-stone">{c.body}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── Medicines ───────────────────────────────────────────────────

export function MedicinesSection() {
  const { familyId, refresh } = useFamily();
  const { t } = usePrefs();
  const doses = useFamilyResource<DoseSlot[]>("/medications/schedule");
  return (
    <div>
      <Title sub={t("meds.sub")}>{t("meds.title")}</Title>
      {doses.loading && !doses.data ? (
        <LoadingCard lines={3} />
      ) : doses.error && !doses.data ? (
        <ErrorState message={doses.error} onRetry={doses.reload} />
      ) : !doses.data?.length ? (
        <EmptyState icon={<Pill className="h-5 w-5" />} title="No medicines today" />
      ) : (
        <div className="space-y-4">
          {doses.data.map((d) => (
            <DoseRow key={`${d.medication_id}-${d.scheduled_time}`} slot={d} familyId={familyId} large onChanged={refresh} />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Ask DOR ─────────────────────────────────────────────────────

export function AskSection() {
  const { familyId, user, refresh } = useFamily();
  const { t } = usePrefs();
  return (
    <div>
      <Title sub={t("ask.sub")}>{t("ask.title")}</Title>
      <Card className="flex h-[70vh] min-h-[32rem] flex-col overflow-hidden">
        <AskDor
          familyId={familyId}
          variant="parent"
          greeting={`नमस्ते ${firstName(user.name)} जी! I can tell you about your medicines and doctor visits, or get help at home.`}
          suggestions={["मेरी दवाई कब है?", "When is my next doctor visit?", "I need medicines delivered", "Book a ride to the doctor"]}
          onAction={refresh}
        />
      </Card>
    </div>
  );
}

// ─── Help ────────────────────────────────────────────────────────

const QUICK_HELP = ["MEDICINE_DELIVERY", "TRANSPORT", "GROCERY", "PLUMBING", "ELECTRICIAN", "OTHER"];

export function HelpSection() {
  const { familyId, user, refresh } = useFamily();
  const toast = useToast();
  const requests = useFamilyResource<ServiceRequest[]>("/service-requests");
  const helpers = useFamilyResource<HelpersToday>("/helpers/today");
  const { t } = usePrefs();
  const [asking, setAsking] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const open = (requests.data || []).filter((r) => ["PENDING", "ASSIGNED", "IN_PROGRESS", "COMPLETED"].includes(r.status));

  const create = async () => {
    if (!asking) return;
    setBusy(true);
    try {
      await api(`/family/${familyId}/service-requests`, { method: "POST", json: { service_type: asking, description: note.trim() || null } });
      toast(t("help.askedToast"));
      setAsking(null);
      setNote("");
      refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <Title sub={t("help.sub")}>{t("help.title")}</Title>
      <WhosComing familyId={familyId} data={helpers.data} t={t} onChanged={() => { void helpers.reload(); void requests.reload(); refresh(); }} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {QUICK_HELP.map((t) => (
          <button key={t} onClick={() => setAsking(t)} className="flex flex-col items-center gap-2 rounded-3xl border border-linen bg-white px-4 py-6 text-center shadow-card transition hover:-translate-y-0.5 hover:border-terra/40">
            <span className="text-4xl" aria-hidden>
              {SERVICE_EMOJI[t]}
            </span>
            <span className="text-lg font-semibold text-ink">{SERVICE_LABEL[t]}</span>
          </button>
        ))}
      </div>
      <div>
        <h2 className="mb-4 font-display text-2xl font-semibold text-ink">{t("help.yourRequests")}</h2>
        {requests.privacy ? null : requests.loading && !requests.data ? (
          <LoadingCard lines={2} />
        ) : !open.length ? (
          <p className="text-lg text-stone">{t("help.nothingPending")}</p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {open.map((r) => (
              <RequestCard key={r.id} req={r} familyId={familyId} viewer="parent" viewerId={user.user_id} onChanged={refresh} />
            ))}
          </div>
        )}
      </div>
      <BillsForParent familyId={familyId} data={helpers.data} t={t} onChanged={() => { void helpers.reload(); void requests.reload(); refresh(); }} />
      <Sheet
        open={Boolean(asking)}
        onClose={() => setAsking(null)}
        title={asking ? `${SERVICE_EMOJI[asking]} ${SERVICE_LABEL[asking]}` : ""}
        description={t("help.detailsHint")}
        footer={
          <>
            <Button variant="ghost" size="lg" onClick={() => setAsking(null)}>
              {t("cancel")}
            </Button>
            <Button size="lg" loading={busy} onClick={create}>
              {t("help.askFamily")}
            </Button>
          </>
        }
      >
        <Field label={t("help.details")}>{(id) => <textarea id={id} rows={3} className={cx(inputClass, "text-lg")} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. BP tablets are finishing" />}</Field>
      </Sheet>
    </div>
  );
}

// ─── Family messages & check-ins ─────────────────────────────────

export function FamilySection() {
  const { familyId, user, members, refresh } = useFamily();
  const messages = useFamilyResource<Message[]>("/messages?limit=80");
  const { t } = usePrefs();
  return (
    <div className="space-y-6">
      <Title sub={t("family.sub")}>{t("family.title")}</Title>
      <div className="flex flex-wrap gap-3">
        {members
          .filter((m) => m.user_id !== user.user_id)
          .map((m) => (
            <CallLink key={m.user_id} phone={m.phone} numberClassName="text-base font-normal text-stone" className="inline-flex items-center gap-3 rounded-full border border-linen bg-white py-2 pl-2 pr-5 text-lg font-semibold text-ink shadow-card hover:border-terra/40">
              <Avatar name={m.name} /> {t("help.call")} {firstName(m.name)}
            </CallLink>
          ))}
      </div>
      <Card className="p-6 sm:p-7">
        <FamilyMessages large familyId={familyId} meId={user.user_id} messages={messages.data} loading={messages.loading} error={messages.error} onReload={() => { void messages.reload(); refresh(); }} />
      </Card>
    </div>
  );
}

// ─── Privacy Centre ──────────────────────────────────────────────

export function PrivacyCentre() {
  const { familyId, refresh } = useFamily();
  const toast = useToast();
  const matrix = useFamilyResource<PrivacyMatrix>("/privacy");
  const log = useFamilyResource<AccessLogEntry[]>("/privacy/access-log?limit=40");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmPause, setConfirmPause] = useState(false);
  const allPaused = matrix.data ? matrix.data.grantees.length > 0 && matrix.data.grantees.every((g) => g.permissions.every((p) => p.is_paused)) : false;

  const pauseAll = async (paused: boolean, granteeId?: string) => {
    setBusy(granteeId || "all");
    try {
      await api(`/family/${familyId}/privacy/pause-all`, { method: "POST", json: { paused, grantee_id: granteeId } });
      toast(paused ? "Sharing paused. Your family sees “paused by parent”." : "Sharing resumed");
      setConfirmPause(false);
      refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const update = async (granteeId: string, module: string, patch: { can_view: boolean; can_edit: boolean; is_paused: boolean }) => {
    setBusy(`${granteeId}:${module}`);
    try {
      await api(`/family/${familyId}/privacy`, { method: "PUT", json: { grantee_id: granteeId, module, ...patch } });
      refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <Title sub="You decide what each family member can see. DOR enforces it — even DOR's assistant can't show what you've hidden.">Privacy Centre</Title>
      <Card className={cx("p-6 sm:p-7", allPaused && "border-amber/40 bg-amber-soft/40")}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-semibold text-ink">{allPaused ? "Sharing is paused" : "Pause all sharing"}</h2>
            <p className="text-lg text-stone">{allPaused ? "Your family can't see your health, medicines, location or documents right now." : "Need some space? Pause everything with one tap. SOS still works."}</p>
          </div>
          <Button size="xl" variant={allPaused ? "success" : "secondary"} loading={busy === "all"} onClick={() => (allPaused ? pauseAll(false) : setConfirmPause(true))}>
            {allPaused ? <PlayCircle className="h-6 w-6" aria-hidden /> : <PauseCircle className="h-6 w-6" aria-hidden />}
            {allPaused ? "Resume sharing" : "Pause sharing"}
          </Button>
        </div>
      </Card>

      {matrix.loading && !matrix.data ? (
        <LoadingCard lines={5} />
      ) : matrix.error && !matrix.data ? (
        <ErrorState message={matrix.error} onRetry={matrix.reload} />
      ) : (
        matrix.data?.grantees.map((g) => (
          <Card key={g.user_id} className="p-6 sm:p-7">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Avatar name={g.name} size="lg" />
                <div>
                  <p className="font-display text-2xl font-semibold text-ink">{g.name}</p>
                  <p className="text-stone">{g.role === "PARENT" ? "Parent" : "Family member"}</p>
                </div>
              </div>
              <Button variant="ghost" size="lg" loading={busy === g.user_id} onClick={() => pauseAll(!g.permissions.every((p) => p.is_paused), g.user_id)}>
                {g.permissions.every((p) => p.is_paused) ? `Resume for ${firstName(g.name)}` : `Pause for ${firstName(g.name)}`}
              </Button>
            </div>
            <ul className="divide-y divide-linen">
              {g.permissions.map((p) => (
                <li key={p.module} className="grid gap-3 py-4 sm:grid-cols-[1fr_auto_auto] sm:items-center">
                  <div>
                    <p className="text-lg font-semibold text-ink">
                      {MODULE_LABEL[p.module]?.label || p.module} {p.is_paused && <Badge tone="attention">Paused</Badge>}
                    </p>
                    <p className="text-stone">{MODULE_LABEL[p.module]?.detail}</p>
                  </div>
                  <div className="sm:w-48">
                    <Toggle label="Can see" checked={p.can_view} disabled={busy === `${g.user_id}:${p.module}`} onChange={(v) => update(g.user_id, p.module, { can_view: v, can_edit: v && p.can_edit, is_paused: p.is_paused })} />
                  </div>
                  <div className="sm:w-48">
                    <Toggle label="Can update" checked={p.can_view && p.can_edit} disabled={!p.can_view || busy === `${g.user_id}:${p.module}`} onChange={(v) => update(g.user_id, p.module, { can_view: p.can_view, can_edit: v, is_paused: p.is_paused })} />
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        ))
      )}

      <Card className="p-6 sm:p-7">
        <h2 className="font-display text-2xl font-semibold text-ink">Access history</h2>
        <p className="text-lg text-stone">Who changed or tried to see your information.</p>
        {!log.data?.length ? (
          <p className="mt-4 text-stone">Nothing recorded yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-linen">
            {log.data.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 py-3">
                <span className="text-lg text-ink">
                  {e.summary}
                  {e.detail && <span className="block text-sm text-stone">{e.detail.replace(/:/g, " · ").toLowerCase()}</span>}
                </span>
                <span className="text-sm text-stone">{e.timestamp ? ago(e.timestamp) : ""}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Sheet
        open={confirmPause}
        onClose={() => setConfirmPause(false)}
        title="Pause all sharing?"
        description="Your family will see “sharing paused by parent” instead of your health, medicines, location, documents and home requests. Emergency SOS keeps working."
        footer={
          <>
            <Button variant="ghost" size="lg" onClick={() => setConfirmPause(false)}>
              Cancel
            </Button>
            <Button size="lg" loading={busy === "all"} onClick={() => pauseAll(true)}>
              Pause sharing
            </Button>
          </>
        }
      >
        <p className="flex items-center gap-2 text-lg text-ink-soft">
          <Smile className="h-5 w-5" aria-hidden /> You can resume any time.
        </p>
      </Sheet>
    </div>
  );
}

// ─── Family Voice ────────────────────────────────────────────────

export function VoiceSection() {
  const { familyId } = useFamily();
  const profiles = useFamilyResource<VoiceProfile[]>("/voice/profiles");
  const settings = useFamilyResource<VoiceAlarmSettings>("/voice/alarm-settings");
  const plan = useFamilyResource<VoicePlan>("/voice/alarm-plan?hours=48");
  const reload = () => {
    void profiles.reload();
    void settings.reload();
    void plan.reload();
  };
  return (
    <FamilyVoiceSettings
      familyId={familyId}
      profiles={profiles.data}
      settings={settings.data}
      plan={plan.data}
      loading={settings.loading || profiles.loading}
      error={settings.error || profiles.error}
      onReload={reload}
    />
  );
}

// ─── Health readings ─────────────────────────────────────────────

export function HealthSection() {
  const { familyId, refresh } = useFamily();
  const { t } = usePrefs();
  const recent = useFamilyResource<Vital[]>("/vitals?days=30");
  return (
    <div className="space-y-6">
      <Title sub={t("health.sub")}>{t("health.title")}</Title>
      <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
        <Card className="p-6 sm:p-7">
          <VitalsLogger familyId={familyId} t={t} onSaved={() => { void recent.reload(); refresh(); }} />
          <p className="mt-4 text-base text-stone">{t("health.disclaimer")}</p>
        </Card>
        <Card className="p-6 sm:p-7">
          <h2 className="mb-3 font-display text-2xl font-semibold text-ink">{t("health.recent")}</h2>
          {recent.loading && !recent.data ? (
            <LoadingCard lines={3} />
          ) : recent.error && !recent.data ? (
            <ErrorState message={recent.error} onRetry={recent.reload} />
          ) : !recent.data?.length ? (
            <p className="text-lg text-stone">{t("health.none")}</p>
          ) : (
            <div className="text-base">
              <VitalsTable readings={recent.data.slice(0, 10)} />
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

// ─── Display, language & location ───────────────────────────────

export function SettingsSection() {
  const { familyId } = useFamily();
  const toast = useToast();
  const { t, lang, setLang, scale, setScale, contrast, setContrast, canRead, reading, readAloud, stopReading } = usePrefs();
  const loc = useFamilyResource<LocationInfo>("/location");
  const [busy, setBusy] = useState(false);
  const sharing = Boolean(loc.data?.sharing_enabled);

  const setSharing = async (on: boolean) => {
    setBusy(true);
    try {
      await api(`/family/${familyId}/location/sharing`, { method: "PUT", json: { enabled: on } });
      if (on && navigator.geolocation) {
        // Ask the browser once now, so the first "At home / Away" shows straight away.
        navigator.geolocation.getCurrentPosition(
          (pos) =>
            void api(`/family/${familyId}/location`, { method: "POST", json: { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy_m: Math.round(pos.coords.accuracy) } })
              .then(() => loc.reload())
              .catch(() => undefined),
          () => toast(t("settings.locationDenied"), "error"),
          { timeout: 20000 },
        );
      }
      await loc.reload();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Title>{t("settings.title")}</Title>
      <Card className="space-y-8 p-6 sm:p-7">
        <section>
          <h2 className="mb-3 flex items-center gap-2 text-xl font-semibold text-ink">
            <Languages className="h-6 w-6 text-terra-deep" aria-hidden /> {t("settings.language")}
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" role="radiogroup" aria-label={t("settings.language")}>
            {LANGUAGES.map((l) => (
              <button
                key={l.code}
                role="radio"
                aria-checked={lang === l.code}
                lang={l.code}
                onClick={() => setLang(l.code)}
                className={cx("h-16 rounded-2xl border-2 text-xl font-semibold", lang === l.code ? "border-terra bg-terra-soft text-terra-deep" : "border-linen bg-white text-ink hover:border-terra/40")}
              >
                {l.label}
              </button>
            ))}
          </div>
        </section>

        <section>
          <label htmlFor="text-size" className="mb-3 flex items-center gap-2 text-xl font-semibold text-ink">
            <Type className="h-6 w-6 text-terra-deep" aria-hidden /> {t("settings.textSize")}
            <span className="ml-auto text-base font-normal text-stone">{Math.round(scale * 100)}%</span>
          </label>
          <div className="flex items-center gap-4">
            <span className="text-base text-stone" aria-hidden>
              A
            </span>
            <input
              id="text-size"
              type="range"
              min={SCALE_MIN}
              max={SCALE_MAX}
              step={0.05}
              value={scale}
              onChange={(e) => setScale(Number(e.target.value))}
              className="h-3 flex-1 accent-[#c4553b]"
              aria-valuetext={`${Math.round(scale * 100)}%`}
            />
            <span className="text-3xl text-stone" aria-hidden>
              A
            </span>
          </div>
        </section>

        <section className="flex items-center gap-4">
          <Contrast className="h-6 w-6 shrink-0 text-terra-deep" aria-hidden />
          <div className="flex-1">
            <Toggle large checked={contrast} onChange={setContrast} label={t("settings.contrast")} description={t("settings.contrastBody")} />
          </div>
        </section>

        <section className="flex flex-wrap items-center gap-4">
          <Volume2 className="h-6 w-6 shrink-0 text-terra-deep" aria-hidden />
          {canRead ? (
            <Button size="lg" variant={reading ? "secondary" : "soft"} onClick={() => (reading ? stopReading() : readAloud())} data-no-read>
              {reading ? t("settings.stopReading") : t("settings.readAloud")}
            </Button>
          ) : (
            <p className="text-lg text-stone">{t("settings.noVoice")}</p>
          )}
        </section>
      </Card>

      <Card className="p-6 sm:p-7">
        <section className="flex items-start gap-4">
          <MapPin className="mt-1 h-6 w-6 shrink-0 text-terra-deep" aria-hidden />
          <div className="flex-1">
            <Toggle large checked={sharing} disabled={busy || loc.loading} onChange={setSharing} label={t("settings.location")} description={sharing ? t("settings.locationOn") : t("settings.locationOff")} />
          </div>
        </section>
      </Card>
    </div>
  );
}
