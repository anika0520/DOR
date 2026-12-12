"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { HandHelping, HeartPulse, Home, Lock, LogOut, MessageCircle, Mic, MoreHorizontal, Pill, Settings2, ShieldAlert, Sparkles, Square, Volume2 } from "lucide-react";
import { FamilyScopeProvider } from "@/components/dashboard/context";
import { cx, Logo, OfflineBanner, Sheet, useOnline } from "@/components/dor/ui";
import { api, clearSession, type SessionUser } from "@/lib/api";
import { useLiveRefresh, useResource } from "@/lib/hooks";
import type { Member } from "@/lib/types";
import { ParentPrefsProvider, usePrefs } from "./prefs";
import { AskSection, FamilySection, HealthSection, HelpSection, HomeSection, MedicinesSection, PrivacyCentre, SettingsSection, VoiceSection } from "./sections";
import { SosFlow } from "./SosFlow";

export type ParentTab = "home" | "medicines" | "ask" | "help" | "family" | "privacy" | "voice" | "health" | "settings";

const TABS: Array<{ key: ParentTab; labelKey: string; icon: React.ElementType }> = [
  { key: "home", labelKey: "nav.home", icon: Home },
  { key: "medicines", labelKey: "nav.medicines", icon: Pill },
  { key: "ask", labelKey: "nav.ask", icon: Sparkles },
  { key: "help", labelKey: "nav.help", icon: HandHelping },
  { key: "family", labelKey: "nav.family", icon: MessageCircle },
  { key: "health", labelKey: "nav.health", icon: HeartPulse },
  { key: "voice", labelKey: "nav.voice", icon: Mic },
  { key: "privacy", labelKey: "nav.privacy", icon: Lock },
  { key: "settings", labelKey: "nav.settings", icon: Settings2 },
];
const BOTTOM: ParentTab[] = ["home", "medicines", "help", "ask", "family"];
const HEARTBEAT_MS = 5 * 60 * 1000;
const LOCATION_MS = 10 * 60 * 1000;

export function ParentApp({ user }: { user: SessionUser }) {
  return (
    <ParentPrefsProvider>
      <ParentShell user={user} />
    </ParentPrefsProvider>
  );
}

/**
 * While Parent Mode is open: tell the family "active today" (no location, no durations), and — only if the
 * parent turned location sharing on — report a position every few minutes so "At home / Away" stays fresh.
 */
function usePresence(familyId: string) {
  useEffect(() => {
    let stopped = false;
    const beat = () => {
      if (document.visibilityState !== "visible") return;
      api(`/family/${familyId}/presence/heartbeat`, { method: "POST" }).catch(() => undefined);
    };
    const report = async () => {
      if (document.visibilityState !== "visible" || !navigator.geolocation) return;
      try {
        const loc = await api<{ sharing_enabled?: boolean }>(`/family/${familyId}/location`);
        if (!loc.sharing_enabled || stopped) return;
      } catch {
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (stopped) return;
          api(`/family/${familyId}/location`, {
            method: "POST",
            json: { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy_m: Math.round(pos.coords.accuracy) },
          }).catch(() => undefined);
        },
        () => undefined,
        { maximumAge: 5 * 60 * 1000, timeout: 20000 },
      );
    };
    beat();
    void report();
    const b = window.setInterval(beat, HEARTBEAT_MS);
    const r = window.setInterval(() => void report(), LOCATION_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") beat();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(b);
      window.clearInterval(r);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [familyId]);
}

function ParentShell({ user }: { user: SessionUser }) {
  const router = useRouter();
  const online = useOnline();
  const familyId = user.family_id as string;
  const [tab, setTab] = useState<ParentTab>("home");
  const [tick, setTick] = useState(0);
  const [lastEvent, setLastEvent] = useState<string | null>(null);
  const [sosOpen, setSosOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const { t, reading, canRead, readAloud, stopReading } = usePrefs();
  usePresence(familyId);
  const members = useResource<Member[]>(`/family/${familyId}/members`);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  const { lastSynced } = useLiveRefresh(familyId, (type) => {
    setLastEvent(type);
    refresh();
  });

  useEffect(() => {
    const sync = () => {
      const key = window.location.hash.replace("#", "") as ParentTab;
      setTab(TABS.some((t) => t.key === key) ? key : "home");
    };
    queueMicrotask(sync);
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const go = useCallback((key: ParentTab) => {
    stopReading();
    setMoreOpen(false);
    setTab(key);
    window.history.replaceState(null, "", `#${key}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [stopReading]);

  const section = (() => {
    switch (tab) {
      case "home":
        return <HomeSection go={go} openSos={() => setSosOpen(true)} />;
      case "medicines":
        return <MedicinesSection />;
      case "ask":
        return <AskSection />;
      case "help":
        return <HelpSection />;
      case "family":
        return <FamilySection />;
      case "privacy":
        return <PrivacyCentre />;
      case "voice":
        return <VoiceSection />;
      case "health":
        return <HealthSection />;
      case "settings":
        return <SettingsSection />;
    }
  })();

  return (
    <FamilyScopeProvider value={{ user, familyId, tick, lastEvent, members: members.data || [], refresh }}>
      <div className="min-h-screen bg-cream pb-28 lg:pb-12">
        <OfflineBanner online={online} lastSynced={lastSynced} />
        <header className="sticky top-0 z-30 border-b border-linen/80 bg-cream/90 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
            <Logo />
            <nav className="ml-6 hidden gap-1 lg:flex" aria-label="Sections">
              {TABS.filter((x) => x.key !== "settings").map((x) => (
                <button
                  key={x.key}
                  onClick={() => go(x.key)}
                  aria-current={tab === x.key ? "page" : undefined}
                  className={cx("rounded-2xl px-3 py-2.5 text-base font-semibold transition", tab === x.key ? "bg-white text-ink shadow-card" : "text-ink-soft hover:bg-white/60")}
                >
                  {t(x.labelKey)}
                </button>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-1">
              {canRead && (
                <button
                  onClick={() => (reading ? stopReading() : readAloud())}
                  aria-pressed={reading}
                  data-no-read
                  className={cx("grid h-11 w-11 place-items-center rounded-full", reading ? "bg-ink text-white" : "text-ink-soft hover:bg-sand")}
                  aria-label={reading ? t("settings.stopReading") : t("settings.readAloud")}
                  title={reading ? t("settings.stopReading") : t("settings.readAloud")}
                >
                  {reading ? <Square className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                </button>
              )}
              <button
                onClick={() => go("settings")}
                aria-current={tab === "settings" ? "page" : undefined}
                className={cx("grid h-11 w-11 place-items-center rounded-full", tab === "settings" ? "bg-ink text-white" : "text-ink-soft hover:bg-sand")}
                aria-label={t("nav.settings")}
                title={t("nav.settings")}
              >
                <Settings2 className="h-5 w-5" />
              </button>
              <button
                onClick={() => setSosOpen(true)}
                className="ml-1 inline-flex h-11 items-center gap-2 rounded-full bg-crimson px-4 font-bold text-white shadow-[0_8px_20px_-10px_rgb(180_35_24/0.8)] hover:bg-[#931c13]"
              >
                <ShieldAlert className="h-5 w-5" aria-hidden /> {t("sos")}
              </button>
              <button
                onClick={() => {
                  clearSession();
                  router.replace("/");
                }}
                className="grid h-11 w-11 place-items-center rounded-full text-stone hover:bg-sand"
                aria-label={t("signOut")}
              >
                <LogOut className="h-5 w-5" />
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-6xl animate-rise px-4 py-6 sm:px-6 lg:py-10" key={tab}>
          {section}
        </main>

        <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-linen bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="Sections">
          <ul className="mx-auto grid max-w-xl grid-cols-6">
            {BOTTOM.map((key) => {
              const x = TABS.find((tb) => tb.key === key)!;
              const Icon = x.icon;
              const active = tab === key;
              return (
                <li key={key}>
                  <button onClick={() => go(key)} aria-current={active ? "page" : undefined} className={cx("flex w-full flex-col items-center gap-1 py-2.5 text-xs font-semibold", active ? "text-terra-deep" : "text-stone")}>
                    <Icon className="h-6 w-6" aria-hidden />
                    <span className="max-w-full truncate px-0.5">{t(x.labelKey)}</span>
                  </button>
                </li>
              );
            })}
            <li>
              <button
                onClick={() => setMoreOpen(true)}
                aria-current={!BOTTOM.includes(tab) ? "page" : undefined}
                className={cx("flex w-full flex-col items-center gap-1 py-2.5 text-xs font-semibold", !BOTTOM.includes(tab) ? "text-terra-deep" : "text-stone")}
              >
                <MoreHorizontal className="h-6 w-6" aria-hidden />
                {t("nav.more")}
              </button>
            </li>
          </ul>
        </nav>

        <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title={t("nav.more")}>
          <ul className="grid gap-2">
            {TABS.filter((x) => !BOTTOM.includes(x.key)).map((x) => {
              const Icon = x.icon;
              return (
                <li key={x.key}>
                  <button onClick={() => go(x.key)} className="flex w-full items-center gap-4 rounded-2xl border border-linen bg-white px-4 py-4 text-left text-lg font-semibold text-ink hover:bg-cream">
                    <Icon className="h-6 w-6 text-terra-deep" aria-hidden /> {t(x.labelKey)}
                  </button>
                </li>
              );
            })}
          </ul>
        </Sheet>

        <SosFlow familyId={familyId} open={sosOpen} onClose={() => setSosOpen(false)} onSent={() => { refresh(); go("home"); }} />
      </div>
    </FamilyScopeProvider>
  );
}
