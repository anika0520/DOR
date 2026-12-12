"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, LogOut, ShieldAlert, Wifi, WifiOff } from "lucide-react";
import { Avatar, Badge, cx, Logo, OfflineBanner, useOnline } from "@/components/dor/ui";
import { clearSession, type SessionUser } from "@/lib/api";
import { firstName } from "@/lib/format";
import { useLiveRefresh, useResource } from "@/lib/hooks";
import type { Family, Member, Notification, SosAlert } from "@/lib/types";
import { AppointmentsSection } from "./AppointmentsSection";
import { FamilyScopeProvider } from "./context";
import { DocumentsSection } from "./DocumentsSection";
import { HealthSection } from "./HealthSection";
import { HelpSection } from "./HelpSection";
import { MedicinesSection } from "./MedicinesSection";
import { SECTIONS, type SectionKey } from "./nav";
import { Overview } from "./Overview";
import { SosSection } from "./SosSection";
import { TimelineSection } from "./TimelineSection";
import { FamilySection, InboxSection, MessagesSection, PrivacySection } from "./Together";
import { VoiceSection } from "./VoiceSection";

function sectionFromHash(): SectionKey {
  if (typeof window === "undefined") return "today";
  const key = window.location.hash.replace("#", "") as SectionKey;
  return SECTIONS.some((s) => s.key === key) ? key : "today";
}

export function ChildDashboard({ user }: { user: SessionUser }) {
  const router = useRouter();
  const familyId = user.family_id as string;
  const online = useOnline();
  const [section, setSection] = useState<SectionKey>("today");
  const [tick, setTick] = useState(0);
  const [lastEvent, setLastEvent] = useState<string | null>(null);

  const members = useResource<Member[]>(`/family/${familyId}/members`);
  const family = useResource<Family>(`/family/${familyId}`);
  const activeSos = useResource<SosAlert[]>(`/family/${familyId}/sos/active`);
  const unread = useResource<Notification[]>(`/family/${familyId}/notifications?unread_only=true&limit=50`);

  const { reload: reloadSos } = activeSos;
  const { reload: reloadUnread } = unread;
  const { reload: reloadMembers } = members;
  const refresh = useCallback(() => {
    setTick((t) => t + 1);
    void reloadSos();
    void reloadUnread();
  }, [reloadSos, reloadUnread]);

  const { connected, lastSynced } = useLiveRefresh(familyId, (type) => {
    setLastEvent(type);
    if (type === "PERMISSIONS_CHANGED") void reloadMembers();
    refresh();
  });

  useEffect(() => {
    const sync = () => setSection(sectionFromHash());
    queueMicrotask(sync);
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const go = useCallback((key: SectionKey) => {
    setSection(key);
    window.history.replaceState(null, "", `#${key}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const signOut = () => {
    clearSession();
    router.replace("/");
  };

  const openSos = (activeSos.data || []).filter((a) => !a.is_drill);
  const unreadCount = unread.data?.length || 0;
  const groups = Array.from(new Set(SECTIONS.map((s) => s.group)));

  const body = (() => {
    switch (section) {
      case "today":
        return <Overview go={go} />;
      case "timeline":
        return <TimelineSection />;
      case "medicines":
        return <MedicinesSection />;
      case "health":
        return <HealthSection />;
      case "appointments":
        return <AppointmentsSection />;
      case "sos":
        return <SosSection />;
      case "help":
        return <HelpSection />;
      case "documents":
        return <DocumentsSection />;
      case "messages":
        return <MessagesSection />;
      case "inbox":
        return <InboxSection onRead={() => void reloadUnread()} />;
      case "family":
        return <FamilySection />;
      case "privacy":
        return <PrivacySection />;
      case "voice":
        return <VoiceSection />;
    }
  })();

  return (
    <FamilyScopeProvider value={{ user, familyId, tick, lastEvent, members: members.data || [], refresh }}>
      <div className="min-h-screen bg-cream">
        <OfflineBanner online={online} lastSynced={lastSynced} />
        <header className="sticky top-0 z-30 border-b border-linen/80 bg-cream/85 backdrop-blur">
          <div className="mx-auto flex max-w-[92rem] items-center gap-4 px-4 py-3 sm:px-6">
            <Logo />
            <span className="hidden h-6 w-px bg-linen sm:block" aria-hidden />
            <span className="hidden truncate text-sm font-semibold text-ink-soft sm:block">{family.data?.name || "Family"}</span>
            <span
              className={cx("hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold md:inline-flex", connected ? "bg-sage-soft text-sage" : "bg-sand text-stone")}
              title={lastSynced ? `Last update ${lastSynced.toLocaleTimeString()}` : undefined}
            >
              {connected ? <Wifi className="h-3.5 w-3.5" aria-hidden /> : <WifiOff className="h-3.5 w-3.5" aria-hidden />}
              {connected ? "Live" : "Reconnecting…"}
            </span>
            <div className="ml-auto flex items-center gap-2">
              <button onClick={() => go("inbox")} className="relative grid h-10 w-10 place-items-center rounded-full hover:bg-sand" aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}>
                <Bell className="h-5 w-5 text-ink-soft" />
                {unreadCount > 0 && (
                  <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-terra px-1 text-[0.65rem] font-bold text-white">{unreadCount > 9 ? "9+" : unreadCount}</span>
                )}
              </button>
              <span className="hidden items-center gap-2 sm:flex">
                <Avatar name={user.name} size="sm" />
                <span className="text-sm font-semibold text-ink">{firstName(user.name)}</span>
              </span>
              <button onClick={signOut} className="grid h-10 w-10 place-items-center rounded-full text-stone hover:bg-sand hover:text-ink" aria-label="Sign out" title="Sign out">
                <LogOut className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>
          <nav className="flex gap-1.5 overflow-x-auto px-4 pb-3 scrollbar-thin lg:hidden" aria-label="Sections">
            {SECTIONS.map((s) => (
              <button
                key={s.key}
                onClick={() => go(s.key)}
                aria-current={section === s.key ? "page" : undefined}
                className={cx("shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold", section === s.key ? "bg-ink text-white" : "bg-white text-ink-soft")}
              >
                {s.label}
              </button>
            ))}
          </nav>
        </header>

        {openSos.length > 0 && section !== "sos" && (
          <button onClick={() => go("sos")} className="flex w-full items-center justify-center gap-3 bg-crimson px-4 py-3 text-white" role="alert">
            <ShieldAlert className="h-5 w-5 animate-pulse" aria-hidden />
            <span className="font-semibold">
              {openSos[0].triggered_by_name ? `${firstName(openSos[0].triggered_by_name)} needs help` : "Emergency in progress"} · {openSos[0].status_label}
            </span>
            <span className="rounded-full bg-white/20 px-3 py-1 text-sm font-semibold">Open SOS tracking →</span>
          </button>
        )}

        <div className="mx-auto flex max-w-[92rem] gap-8 px-4 py-6 sm:px-6 lg:py-8">
          <aside className="sticky top-24 hidden h-[calc(100vh-7rem)] w-60 shrink-0 overflow-y-auto lg:block" aria-label="Sections">
            <nav className="space-y-6">
              {groups.map((g) => (
                <div key={g}>
                  <p className="mb-2 px-3 text-[0.7rem] font-bold uppercase tracking-wider text-stone">{g}</p>
                  <ul className="space-y-0.5">
                    {SECTIONS.filter((s) => s.group === g).map((s) => {
                      const Icon = s.icon;
                      const active = section === s.key;
                      return (
                        <li key={s.key}>
                          <button
                            onClick={() => go(s.key)}
                            aria-current={active ? "page" : undefined}
                            className={cx(
                              "flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-[0.95rem] font-semibold transition",
                              active ? "bg-white text-ink shadow-card" : "text-ink-soft hover:bg-white/60 hover:text-ink",
                            )}
                          >
                            <Icon className={cx("h-[1.1rem] w-[1.1rem]", active ? "text-terra" : "text-stone")} aria-hidden />
                            <span className="flex-1">{s.label}</span>
                            {s.key === "inbox" && unreadCount > 0 && <Badge tone="brand">{unreadCount}</Badge>}
                            {s.key === "sos" && openSos.length > 0 && <Badge tone="critical">{openSos.length}</Badge>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </nav>
          </aside>
          <main className="min-w-0 flex-1 animate-rise" key={section}>
            {body}
          </main>
        </div>
      </div>
    </FamilyScopeProvider>
  );
}
