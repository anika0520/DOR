"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { History } from "lucide-react";
import { Button, Card, cx, EmptyState, ErrorState, LoadingCard, SectionHeader } from "@/components/dor/ui";
import { api, errorMessage } from "@/lib/api";
import { dayLabel, timeOf } from "@/lib/format";
import type { TimelineEvent } from "@/lib/types";
import { useFamily, useFamilyResource, useMemberNames } from "./context";

const PAGE = 30;

function mergeEvents(...lists: TimelineEvent[][]): TimelineEvent[] {
  const byId = new Map<string, TimelineEvent>();
  for (const list of lists) for (const ev of list) byId.set(ev.id, ev);
  return Array.from(byId.values()).sort((a, b) => (a.timestamp === b.timestamp ? (a.id < b.id ? 1 : -1) : a.timestamp < b.timestamp ? 1 : -1));
}

const FILTERS: Array<{ key: string; label: string }> = [
  { key: "ALL", label: "Everything" },
  { key: "MEDICATION", label: "Medicines" },
  { key: "APPOINTMENT", label: "Visits" },
  { key: "EMERGENCY", label: "Emergencies" },
  { key: "CHECK_IN", label: "Check-ins" },
  { key: "HEALTH", label: "Health readings" },
  { key: "MESSAGE", label: "Messages" },
  { key: "HOME", label: "Home help" },
  { key: "LOCATION", label: "Location" },
  { key: "REMINDER", label: "Reminders & documents" },
];

const DOT: Record<string, string> = {
  CRITICAL: "bg-crimson",
  IMPORTANT: "bg-amber",
  INFO: "bg-sage",
};

export function TimelineSection() {
  const { familyId } = useFamily();
  const [filter, setFilter] = useState("ALL");
  const typeParam = filter === "ALL" ? "" : `&event_type=${filter}`;
  // The newest page refreshes live; older pages are fetched with a cursor and kept alongside.
  const timeline = useFamilyResource<TimelineEvent[]>(`/timeline?limit=${PAGE}${typeParam}`);
  const names = useMemberNames();
  const [older, setOlder] = useState<{ filter: string; events: TimelineEvent[]; done: boolean }>({ filter, events: [], done: false });
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const prevFirst = useRef<{ filter: string; events: TimelineEvent[] } | null>(null);

  // When a live refresh replaces the newest page, keep what it used to hold (events pushed down
  // by new arrivals) so there is never a gap between the live page and the pages loaded earlier.
  useEffect(() => {
    const first = timeline.data;
    if (!first) return;
    const prev = prevFirst.current;
    prevFirst.current = { filter, events: first };
    if (prev && prev.filter === filter && older.filter === filter && older.events.length) {
      queueMicrotask(() => setOlder((o) => (o.filter === filter ? { ...o, events: mergeEvents(o.events, prev.events) } : o)));
    }
  }, [timeline.data, filter, older.filter, older.events.length]);

  const sameFilterOlder = older.filter === filter ? older : { filter, events: [], done: false };
  const items = useMemo(() => mergeEvents(timeline.data || [], sameFilterOlder.events), [timeline.data, sameFilterOlder.events]);
  const firstPageFull = (timeline.data?.length || 0) >= PAGE;
  const canLoadMore = firstPageFull && !sameFilterOlder.done;

  const loadOlder = async () => {
    const last = items[items.length - 1];
    if (!last) return;
    setLoadingOlder(true);
    setOlderError(null);
    const forFilter = filter;
    try {
      const page = await api<TimelineEvent[]>(
        `/family/${familyId}/timeline?limit=${PAGE}${typeParam}&before=${encodeURIComponent(last.timestamp)}&before_id=${encodeURIComponent(last.id)}`,
      );
      setOlder((o) => {
        const base = o.filter === forFilter ? o.events : [];
        return { filter: forFilter, events: mergeEvents(base, page), done: page.length < PAGE };
      });
    } catch (err) {
      setOlderError(errorMessage(err));
    } finally {
      setLoadingOlder(false);
    }
  };
  const groups: Array<[string, TimelineEvent[]]> = [];
  for (const ev of items) {
    const label = dayLabel(ev.timestamp);
    const last = groups[groups.length - 1];
    if (last && last[0] === label) last[1].push(ev);
    else groups.push([label, [ev]]);
  }

  return (
    <Card className="p-6">
      <SectionHeader title="Family Timeline" subtitle="Everything that happened, as it happened. Private modules stay hidden." />
      <div className="mb-6 flex gap-2 overflow-x-auto pb-1 scrollbar-thin" role="tablist" aria-label="Filter timeline">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => setFilter(f.key)}
            className={cx(
              "shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold transition",
              filter === f.key ? "bg-ink text-white" : "bg-sand text-ink-soft hover:bg-linen",
            )}
          >
            {f.label}
          </button>
        ))}
      </div>
      {timeline.loading && !timeline.data ? (
        <LoadingCard lines={5} />
      ) : timeline.error && !timeline.data ? (
        <ErrorState message={timeline.error} onRetry={timeline.reload} />
      ) : !items.length ? (
        <EmptyState icon={<History className="h-5 w-5" />} title="Nothing here yet" body="Events appear as medicines are taken, visits happen and family members check in." />
      ) : (
        <div className="space-y-6">
          {groups.map(([label, evs]) => (
            <div key={label}>
              <p className="mb-3 text-xs font-bold uppercase tracking-wider text-stone">{label}</p>
              <ol className="relative space-y-4 border-l-2 border-linen pl-6">
                {evs.map((ev) => (
                  <li key={ev.id} className="relative animate-rise">
                    <span className={cx("absolute -left-[1.95rem] top-1.5 h-3 w-3 rounded-full ring-4 ring-white", DOT[ev.severity] || "bg-stone")} aria-hidden />
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <p className="font-semibold text-ink">{ev.title}</p>
                      <span className="text-xs font-medium text-stone">{timeOf(ev.timestamp)}</span>
                    </div>
                    {ev.description && <p className="text-sm text-ink-soft">{ev.description}</p>}
                    <p className="mt-0.5 text-xs text-stone">
                      {ev.event_type.replace("_", " ").toLowerCase()}
                      {ev.actor_id && names[ev.actor_id] ? ` · ${names[ev.actor_id]}` : ""}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          ))}
          {canLoadMore && (
            <div className="flex flex-col items-center gap-2 pt-2">
              {olderError && <ErrorState message={olderError} compact />}
              <Button variant="secondary" onClick={loadOlder} loading={loadingOlder}>
                Load older events
              </Button>
            </div>
          )}
          {!canLoadMore && items.length > PAGE && <p className="text-center text-sm text-stone">That&apos;s the beginning of the timeline.</p>}
        </div>
      )}
    </Card>
  );
}
