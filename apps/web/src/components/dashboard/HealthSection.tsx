"use client";

import React, { useState } from "react";
import { HeartPulse } from "lucide-react";
import { KIND_LABEL, VitalAlerts, VitalsChart, VitalsTable } from "@/components/dor/wellbeing";
import { Card, EmptyState, ErrorState, LoadingCard, PrivateState, SectionHeader, Segmented, useToast } from "@/components/dor/ui";
import { api, errorMessage } from "@/lib/api";
import type { Vital, VitalKind, VitalSummary } from "@/lib/types";
import { useFamily, useFamilyResource } from "./context";

const RANGES = [
  { value: "14", label: "2 weeks" },
  { value: "30", label: "30 days" },
  { value: "90", label: "3 months" },
] as const;

export function HealthSection() {
  const { familyId, user, refresh } = useFamily();
  const toast = useToast();
  const [days, setDays] = useState<"14" | "30" | "90">("30");
  const readings = useFamilyResource<Vital[]>(`/vitals?days=${days}`);
  const summary = useFamilyResource<VitalSummary>("/vitals/summary");

  if (readings.privacy) {
    return (
      <Card className="p-6">
        <SectionHeader title="Health readings" />
        <PrivateState message={readings.privacy} />
      </Card>
    );
  }

  const remove = async (v: Vital) => {
    try {
      await api(`/family/${familyId}/vitals/${v.id}`, { method: "DELETE" });
      toast("Reading removed");
      void readings.reload();
      refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  const data = readings.data || [];
  return (
    <div className="space-y-6">
      <Card className="p-6">
        <SectionHeader
          title="Health readings"
          subtitle="BP, sugar and weight logged at home. Gentle alerts appear when readings stay out of range."
          action={<Segmented label="Time range" value={days} onChange={setDays} options={RANGES.map((r) => ({ value: r.value, label: r.label }))} />}
        />
        {summary.data && <VitalAlerts alerts={summary.data.alerts} />}
        {summary.data?.disclaimer && <p className="mt-3 text-xs text-stone">{summary.data.disclaimer}</p>}
      </Card>
      {readings.loading && !readings.data ? (
        <LoadingCard lines={4} />
      ) : readings.error && !readings.data ? (
        <ErrorState message={readings.error} onRetry={readings.reload} />
      ) : !data.length ? (
        <EmptyState icon={<HeartPulse className="h-5 w-5" />} title="No readings yet" body="When a reading is logged in Parent Mode (Health), the trend appears here." />
      ) : (
        <div className="grid gap-6 xl:grid-cols-3">
          {(["BLOOD_PRESSURE", "BLOOD_SUGAR", "WEIGHT"] as VitalKind[]).map((kind) => {
            const rows = data.filter((r) => r.kind === kind);
            const latest = summary.data?.kinds?.[kind]?.latest;
            return (
              <Card key={kind} className="p-5">
                <div className="mb-3 flex items-baseline justify-between gap-2">
                  <h3 className="font-display text-lg font-semibold text-ink">{KIND_LABEL[kind]}</h3>
                  {latest && <span className="text-sm font-semibold text-ink-soft">Latest {latest.label}</span>}
                </div>
                <VitalsChart kind={kind} readings={rows} />
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm font-semibold text-stone">Show readings ({rows.length})</summary>
                  <div className="mt-2">
                    <VitalsTable readings={rows} canDelete={(v) => v.recorded_by === user.user_id} onDelete={remove} />
                  </div>
                </details>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
