"use client";

import React from "react";
import { Activity, CalendarDays, HeartPulse, Heart, MapPin, Pill, Sparkles } from "lucide-react";
import { AskDor } from "@/components/dor/AskDor";
import { Story } from "@/components/dor/care";
import { PayRequestsBanner } from "@/components/dor/help-cards";
import { VitalAlerts } from "@/components/dor/wellbeing";
import { Badge, Card, ErrorState, LoadingCard, SectionHeader, Stat } from "@/components/dor/ui";
import { ago, firstName, whenLabel } from "@/lib/format";
import type { Appointment, Briefing, LocationInfo, Pulse, ServiceRequest, StoryItem } from "@/lib/types";
import { useFamily, useFamilyResource, useMemberNames } from "./context";
import type { SectionKey } from "./nav";

const STORY_TARGET: Record<string, SectionKey> = {
  SOS: "sos",
  MEDICATION: "medicines",
  REFILL: "medicines",
  APPOINTMENT: "appointments",
  HOME: "help",
  MESSAGE: "messages",
  CHECK_IN: "timeline",
};

export function Overview({ go }: { go: (s: SectionKey) => void }) {
  const { familyId, user, refresh } = useFamily();
  const pulse = useFamilyResource<Pulse>("/pulse");
  const appts = useFamilyResource<Appointment[]>("/appointments");
  const location = useFamilyResource<LocationInfo>("/location");
  const briefing = useFamilyResource<Briefing | null>("/briefing/latest");
  const requests = useFamilyResource<ServiceRequest[]>("/service-requests");
  const names = useMemberNames();

  const p = pulse.data;
  const next = (appts.data || []).filter((a) => ["UPCOMING", "CONFIRMED"].includes(a.status) && new Date(a.date) > new Date())[0];
  const doses = p?.doses_today;
  const parent = firstName(p?.parent_name) || "your parent";

  return (
    <div className="space-y-6">
      {requests.data && <PayRequestsBanner familyId={familyId} requests={requests.data} names={names} onPaid={() => { void requests.reload(); refresh(); }} />}
      <div className="grid gap-6 xl:grid-cols-[1.35fr_1fr]">
        <Card className="overflow-hidden">
          <div className="relative bg-gradient-to-br from-ink to-[#2c3346] px-6 pb-6 pt-7 text-cream">
            <p className="text-sm text-cream/70">{p?.greeting || `Hello, ${firstName(user.name)}`}</p>
            <h2 className="mt-1 font-display text-3xl font-semibold tracking-tight">Today&apos;s Family Pulse</h2>
            <p className="mt-2 max-w-lg text-cream/75">
              {p ? (p.all_clear ? `All is calm with ${parent} today.` : `A few things about ${parent} today.`) : "Gathering today's picture…"}
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              {p?.activity && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-sm" title={p.activity.last_activity || undefined}>
                  <Activity className="h-3.5 w-3.5" aria-hidden />
                  {p.activity.active_today ? `Active today · ${ago(p.activity.last_active_at)}` : "Not active yet today"}
                </span>
              )}
              {p?.last_check_in && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-sm">
                  <Heart className="h-3.5 w-3.5" aria-hidden /> Checked in {ago(p.last_check_in.at)}
                </span>
              )}
              {location.data && !location.privacy && (
                <button onClick={() => go("family")} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-sm hover:bg-white/20">
                  <MapPin className="h-3.5 w-3.5" aria-hidden />
                  {location.data.sharing_enabled === false
                    ? "Location sharing off"
                    : !location.data.geofence?.configured
                      ? "Set up home area"
                      : location.data.status === "HOME"
                        ? "At home"
                        : location.data.status === "AWAY"
                          ? "Away from home"
                          : "Location unknown"}
                  {location.data.sharing_enabled !== false && location.data.status !== "UNKNOWN" && location.data.is_stale ? " · last known" : ""}
                </button>
              )}
            </div>
          </div>
          <div className="px-6 py-3">
            {pulse.loading && !p ? (
              <div className="py-4">
                <LoadingCard lines={3} />
              </div>
            ) : pulse.error && !p ? (
              <div className="py-4">
                <ErrorState message={pulse.error} onRetry={pulse.reload} />
              </div>
            ) : (
              <Story items={p?.story || []} onSelect={(item: StoryItem) => STORY_TARGET[item.kind] && go(STORY_TARGET[item.kind])} />
            )}
          </div>
        </Card>

        <Card className="flex h-[30rem] flex-col overflow-hidden xl:h-auto">
          <div className="px-5 pt-5">
            <SectionHeader title="Ask DOR" subtitle="Questions about medicines, visits, documents — actions always ask first." />
          </div>
          <div className="min-h-0 flex-1">
            <AskDor
              familyId={familyId}
              variant="child"
              greeting={`Hi ${firstName(user.name)}! Ask me anything about ${parent}'s care.`}
              suggestions={[`How is ${parent}'s medicine adherence this week?`, "When is the next appointment?", "What did the last prescription say?", "Book a cab for the next visit"]}
              onAction={refresh}
            />
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button onClick={() => go("medicines")} className="text-left">
          <Stat
            label="Doses today"
            value={p?.medication === "Private" ? "Private" : doses ? `${doses.taken}/${doses.total}` : "—"}
            hint={p?.medication_detail}
            tone={doses?.missed ? "critical" : doses?.due ? "attention" : "good"}
          />
        </button>
        <button onClick={() => go("appointments")} className="text-left">
          <Stat label="Next visit" value={next ? whenLabel(next.date).split(",")[0] : appts.privacy ? "Private" : "None"} hint={next ? next.doctor_name : p?.appointment_detail} tone="info" />
        </button>
        <button onClick={() => go("help")} className="text-left">
          <Stat label="Open requests" value={p?.open_requests ?? "—"} hint={p?.home_detail || "Home help"} tone={p?.open_requests ? "brand" : "neutral"} />
        </button>
        <button onClick={() => go("sos")} className="text-left">
          <Stat label="Emergencies" value={p?.active_sos?.length ? `${p.active_sos.length} open` : "None"} hint="SOS tracking" tone={p?.active_sos?.length ? "critical" : "good"} />
        </button>
      </div>

      {p?.vitals_alerts && p.vitals_alerts.length > 0 && (
        <Card className="p-6">
          <SectionHeader
            title="Health readings"
            subtitle="From readings logged at home this week"
            action={
              <button onClick={() => go("health")} className="inline-flex items-center gap-1.5 text-sm font-semibold text-terra-deep hover:underline">
                <HeartPulse className="h-4 w-4" aria-hidden /> See trends
              </button>
            }
          />
          <VitalAlerts alerts={p.vitals_alerts} />
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-6">
          <SectionHeader title="Daily briefing" subtitle="Written from today's real events" action={<Sparkles className="h-5 w-5 text-terra" aria-hidden />} />
          {briefing.data ? (
            <>
              <p className="leading-relaxed text-ink-soft">{briefing.data.summary}</p>
              <p className="mt-3 text-xs text-stone">{new Date(briefing.data.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</p>
            </>
          ) : (
            <p className="text-sm text-stone">The first briefing appears after today&apos;s morning summary runs.</p>
          )}
        </Card>
        <Card className="p-6">
          <SectionHeader title="Coming up" />
          <ul className="space-y-3">
            {next ? (
              <li className="flex items-center gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-2xl bg-sky-soft text-sky">
                  <CalendarDays className="h-5 w-5" aria-hidden />
                </span>
                <span className="flex-1">
                  <span className="block font-semibold text-ink">{next.doctor_name}</span>
                  <span className="text-sm text-stone">
                    {whenLabel(next.date)}
                    {next.location ? ` · ${next.location}` : ""}
                  </span>
                </span>
                {next.transport_required && <Badge tone="info">Ride needed</Badge>}
              </li>
            ) : (
              <li className="text-sm text-stone">{appts.privacy || "No upcoming appointments."}</li>
            )}
            {doses && doses.upcoming > 0 && (
              <li className="flex items-center gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-2xl bg-terra-soft text-terra-deep">
                  <Pill className="h-5 w-5" aria-hidden />
                </span>
                <span className="text-ink">
                  {doses.upcoming} more dose{doses.upcoming === 1 ? "" : "s"} later today
                </span>
              </li>
            )}
          </ul>
        </Card>
      </div>
    </div>
  );
}
