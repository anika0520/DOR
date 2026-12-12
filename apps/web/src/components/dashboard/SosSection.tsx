"use client";

import React, { useMemo, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { SosIncident, type ResponderOption } from "@/components/dor/care";
import { Badge, Button, Card, EmptyState, ErrorState, LoadingCard, SectionHeader, Sheet, useToast } from "@/components/dor/ui";
import { api, errorMessage } from "@/lib/api";
import { whenLabel } from "@/lib/format";
import type { SosAlert, TrustedContact } from "@/lib/types";
import { useFamily, useFamilyResource } from "./context";

const OUTCOME: Record<string, { label: string; tone: "good" | "neutral" | "attention" }> = {
  RESOLVED: { label: "Resolved", tone: "good" },
  CANCELLED: { label: "Cancelled — they were okay", tone: "neutral" },
  FALSE_ALARM: { label: "False alarm", tone: "neutral" },
};

export function useResponders(): ResponderOption[] {
  const { members, user } = useFamily();
  const contacts = useFamilyResource<TrustedContact[]>("/trusted-contacts");
  return useMemo(
    () => [
      ...(contacts.data || []).filter((c) => c.can_receive_sos).map((c) => ({ id: c.id, label: `${c.name} (${c.relationship.replace("_", " ").toLowerCase()})`, kind: "contact" as const, phone: c.phone })),
      ...members.filter((m) => m.role === "CHILD").map((m) => ({ id: m.user_id, label: m.user_id === user.user_id ? `${m.name} (you)` : m.name, kind: "member" as const, phone: m.phone })),
    ],
    [contacts.data, members, user.user_id],
  );
}

export function SosSection() {
  const { familyId, refresh } = useFamily();
  const toast = useToast();
  const active = useFamilyResource<SosAlert[]>("/sos/active");
  const history = useFamilyResource<SosAlert[]>("/sos/history?limit=30");
  const responders = useResponders();
  const [drillOpen, setDrillOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<SosAlert | null>(null);

  const startDrill = async () => {
    setBusy(true);
    try {
      await api(`/family/${familyId}/sos`, { method: "POST", json: { category: "OTHER", is_drill: true, share_location: false, note: "Practice drill from the family dashboard", source: "DASHBOARD" } });
      toast("Practice drill started — only DOR family members are notified");
      setDrillOpen(false);
      refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const openDetail = async (id: string) => {
    try {
      setDetail(await api<SosAlert>(`/family/${familyId}/sos/${id}`));
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  const closed = (history.data || []).filter((a) => !["ACTIVE", "ACKNOWLEDGED", "RESPONDER_ASSIGNED", "IN_PROGRESS"].includes(a.status));

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <SectionHeader
          title="Emergency SOS"
          subtitle="Every step is tracked: who saw it, who is responding, and how it ended."
          action={
            <Button variant="secondary" size="sm" onClick={() => setDrillOpen(true)}>
              Run a practice drill
            </Button>
          }
        />
        {active.loading && !active.data ? (
          <LoadingCard lines={3} />
        ) : active.error && !active.data ? (
          <ErrorState message={active.error} onRetry={active.reload} />
        ) : !active.data?.length ? (
          <EmptyState icon={<ShieldCheck className="h-5 w-5" />} title="No open emergencies" body="If your parent presses SOS, it appears here instantly with live status." />
        ) : (
          <div className="space-y-4">
            {active.data.map((a) => (
              <SosIncident key={a.id} alert={a} familyId={familyId} viewer="child" responders={responders} onChanged={refresh} />
            ))}
          </div>
        )}
      </Card>

      <Card className="p-6">
        <SectionHeader title="History" />
        {!closed.length ? (
          <p className="text-sm text-stone">No past emergencies.</p>
        ) : (
          <ul className="divide-y divide-linen">
            {closed.map((a) => (
              <li key={a.id}>
                <button onClick={() => openDetail(a.id)} className="flex w-full flex-wrap items-center justify-between gap-3 py-3 text-left hover:bg-cream/60">
                  <span>
                    <span className="flex items-center gap-2 font-semibold text-ink">
                      <ShieldAlert className="h-4 w-4 text-stone" aria-hidden />
                      {a.is_drill ? "Drill" : a.category.charAt(0) + a.category.slice(1).toLowerCase()} · {a.triggered_by_name || "Family member"}
                    </span>
                    <span className="text-sm text-stone">{whenLabel(a.created_at)}{a.resolution_notes ? ` · ${a.resolution_notes}` : ""}</span>
                  </span>
                  <Badge tone={OUTCOME[a.status]?.tone || "neutral"}>{OUTCOME[a.status]?.label || a.status_label}</Badge>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Sheet
        open={drillOpen}
        onClose={() => setDrillOpen(false)}
        title="Start a practice drill?"
        description="Drills walk the family through the SOS steps. No SMS, WhatsApp or calls are sent and it's clearly labelled as practice."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDrillOpen(false)}>
              Cancel
            </Button>
            <Button onClick={startDrill} loading={busy}>
              Start drill
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-soft">In a real emergency, call 112 first. DOR never contacts emergency services for you.</p>
      </Sheet>

      {detail && (
        <Sheet open onClose={() => setDetail(null)} title="Incident record" size="lg">
          <SosIncident alert={detail} familyId={familyId} viewer="child" responders={[]} onChanged={() => openDetail(detail.id)} />
        </Sheet>
      )}
    </div>
  );
}
