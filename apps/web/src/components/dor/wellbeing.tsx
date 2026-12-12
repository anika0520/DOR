"use client";

import React, { useMemo, useState } from "react";
import { Activity, AlertTriangle, HeartPulse } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { ago } from "@/lib/format";
import { clientId } from "@/lib/hooks";
import type { Vital, VitalAlert, VitalKind } from "@/lib/types";
import { Badge, Button, cx, inputClass, Segmented, useToast } from "./ui";

// Validated categorical pair (light surface): upper/lower BP lines, always direct-labelled.
const SERIES = { upper: "#c4553b", lower: "#2b78b8", single: "#c4553b" };
const THRESHOLD: Record<VitalKind, number[]> = { BLOOD_PRESSURE: [140, 90], BLOOD_SUGAR: [130], WEIGHT: [] };
export const KIND_LABEL: Record<VitalKind, string> = { BLOOD_PRESSURE: "Blood pressure", BLOOD_SUGAR: "Sugar", WEIGHT: "Weight" };
const UNIT: Record<VitalKind, string> = { BLOOD_PRESSURE: "mmHg", BLOOD_SUGAR: "mg/dL", WEIGHT: "kg" };

/** Soft "Active today" chip: only whether a parent used DOR today, never where or for how long. */
export function ActiveToday({ activity, name }: { activity?: { active_today: boolean; last_active_at: string; last_activity?: string | null } | null; name?: string }) {
  if (!activity) return null;
  return activity.active_today ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-sage-soft px-3 py-1 text-xs font-semibold text-sage" title={activity.last_activity || undefined}>
      <Activity className="h-3.5 w-3.5" aria-hidden /> {name ? `${name} was active today` : "Active today"} · {ago(activity.last_active_at)}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-sand px-3 py-1 text-xs font-semibold text-stone">
      <Activity className="h-3.5 w-3.5" aria-hidden /> Not active yet today
    </span>
  );
}

export function VitalAlerts({ alerts }: { alerts: VitalAlert[] }) {
  if (!alerts.length) return null;
  return (
    <ul className="space-y-2">
      {alerts.map((a, i) => (
        <li key={`${a.kind}-${i}`} className={cx("flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm", a.severity === "IMPORTANT" ? "bg-amber-soft text-ink" : "bg-sand text-ink-soft")}>
          <AlertTriangle className={cx("mt-0.5 h-4 w-4 shrink-0", a.severity === "IMPORTANT" ? "text-amber" : "text-stone")} aria-hidden />
          <span>{a.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** One measure per chart (single y-axis), threshold as a dashed reference, hover/focus tooltip per reading. */
export function VitalsChart({ kind, readings }: { kind: VitalKind; readings: Vital[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const points = useMemo(() => readings.filter((r) => r.kind === kind).slice().sort((a, b) => (a.measured_at < b.measured_at ? -1 : 1)), [readings, kind]);
  if (points.length < 2) {
    return <p className="rounded-2xl bg-sand px-4 py-6 text-center text-sm text-stone">{points.length ? "One reading so far. A trend appears after the second." : "No readings yet."}</p>;
  }
  const W = 560;
  const H = 180;
  const pad = { l: 36, r: 56, t: 14, b: 24 };
  const series =
    kind === "BLOOD_PRESSURE"
      ? [
          { key: "upper", label: "Upper", color: SERIES.upper, values: points.map((p) => p.systolic ?? 0) },
          { key: "lower", label: "Lower", color: SERIES.lower, values: points.map((p) => p.diastolic ?? 0) },
        ]
      : [{ key: "v", label: "", color: SERIES.single, values: points.map((p) => p.value ?? 0) }];
  const all = series.flatMap((s) => s.values).concat(THRESHOLD[kind]);
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  const span = Math.max(hi - lo, kind === "WEIGHT" ? 2 : 20);
  lo = Math.floor(lo - span * 0.15);
  hi = Math.ceil(hi + span * 0.15);
  const t0 = new Date(points[0].measured_at).getTime();
  const t1 = new Date(points[points.length - 1].measured_at).getTime();
  const x = (iso: string) => pad.l + ((new Date(iso).getTime() - t0) / Math.max(t1 - t0, 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const ticks = [lo, Math.round((lo + hi) / 2), hi];
  const active = hover !== null ? points[hover] : null;

  return (
    <figure className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${KIND_LABEL[kind]} trend, ${points.length} readings`} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--color-linen)" strokeWidth={1} />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize={10} fill="var(--color-stone)">
              {t}
            </text>
          </g>
        ))}
        {THRESHOLD[kind].map((t) => (
          <g key={`th-${t}`}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--color-amber)" strokeWidth={1} strokeDasharray="4 4" />
            <text x={W - pad.r + 4} y={y(t) + 3} fontSize={9} fill="var(--color-amber)">
              {t} limit
            </text>
          </g>
        ))}
        <text x={pad.l} y={H - 6} fontSize={10} fill="var(--color-stone)">
          {new Date(points[0].measured_at).toLocaleDateString([], { day: "numeric", month: "short" })}
        </text>
        <text x={W - pad.r} y={H - 6} textAnchor="end" fontSize={10} fill="var(--color-stone)">
          {new Date(points[points.length - 1].measured_at).toLocaleDateString([], { day: "numeric", month: "short" })}
        </text>
        {active && <line x1={x(active.measured_at)} x2={x(active.measured_at)} y1={pad.t} y2={H - pad.b} stroke="var(--color-stone)" strokeWidth={1} />}
        {series.map((s) => (
          <g key={s.key}>
            <polyline fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={points.map((p, i) => `${x(p.measured_at)},${y(s.values[i])}`).join(" ")} />
            {points.map((p, i) => (
              <circle key={p.id} cx={x(p.measured_at)} cy={y(s.values[i])} r={hover === i ? 5 : 4} fill={s.color} stroke="#fff" strokeWidth={2} />
            ))}
            {s.label && (
              <text x={W - pad.r + 4} y={y(s.values[s.values.length - 1]) + 4} fontSize={11} fontWeight={600} fill="var(--color-ink-soft)">
                {s.label}
              </text>
            )}
          </g>
        ))}
        {points.map((p, i) => {
          const cx0 = x(p.measured_at);
          const prev = i > 0 ? x(points[i - 1].measured_at) : pad.l;
          const next = i < points.length - 1 ? x(points[i + 1].measured_at) : W - pad.r;
          return (
            <rect
              key={`hit-${p.id}`}
              x={(prev + cx0) / 2}
              y={pad.t}
              width={Math.max((next - prev) / 2, 8)}
              height={H - pad.t - pad.b}
              fill="transparent"
              tabIndex={0}
              aria-label={`${p.label}, ${new Date(p.measured_at).toLocaleString()}`}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
            />
          );
        })}
      </svg>
      {active && (
        <div className="pointer-events-none absolute top-0 rounded-xl bg-ink px-3 py-2 text-xs text-white shadow-lift" style={{ left: `${Math.min(Math.max((x(active.measured_at) / W) * 100, 5), 70)}%` }}>
          <p className="font-semibold">{active.label}</p>
          <p className="opacity-80">{new Date(active.measured_at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</p>
          {active.flag && <p className="mt-0.5 font-semibold">Reads {active.flag.toLowerCase()}</p>}
        </div>
      )}
    </figure>
  );
}

/** Readings table: the accessible view of the chart, and where a reading can be removed. */
export function VitalsTable({ readings, canDelete, onDelete }: { readings: Vital[]; canDelete?: (v: Vital) => boolean; onDelete?: (v: Vital) => void }) {
  if (!readings.length) return null;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs uppercase tracking-wider text-stone">
          <th className="py-2 font-bold">When</th>
          <th className="py-2 font-bold">Reading</th>
          <th className="py-2 font-bold" />
        </tr>
      </thead>
      <tbody className="divide-y divide-linen">
        {readings.map((r) => (
          <tr key={r.id}>
            <td className="py-2 text-stone">{new Date(r.measured_at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</td>
            <td className="py-2 font-semibold text-ink">
              {r.label} {r.flag && <Badge tone="attention">{r.flag.toLowerCase()}</Badge>}
            </td>
            <td className="py-2 text-right">
              {onDelete && canDelete?.(r) && (
                <button className="text-xs font-semibold text-stone hover:text-crimson" onClick={() => onDelete(r)}>
                  Remove
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Big, forgiving logging form for Parent Mode. `t` comes from the parent's language preferences. */
export function VitalsLogger({ familyId, t, onSaved }: { familyId: string; t: (k: string) => string; onSaved: () => void }) {
  const toast = useToast();
  const [kind, setKind] = useState<VitalKind>("BLOOD_PRESSURE");
  const [upper, setUpper] = useState("");
  const [lower, setLower] = useState("");
  const [pulse, setPulse] = useState("");
  const [value, setValue] = useState("");
  const [context, setContext] = useState<"FASTING" | "AFTER_MEAL" | "RANDOM">("FASTING");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const big = cx(inputClass, "h-16 text-center text-3xl font-semibold tabular-nums");

  const save = async () => {
    setError(null);
    const body: Record<string, unknown> = { kind, client_id: clientId() };
    if (kind === "BLOOD_PRESSURE") {
      Object.assign(body, { systolic: Number(upper) || null, diastolic: Number(lower) || null, pulse: Number(pulse) || null });
    } else {
      body.value = Number(value) || null;
      if (kind === "BLOOD_SUGAR") body.context = context;
    }
    setBusy(true);
    try {
      const saved = await api<Vital>(`/family/${familyId}/vitals`, { method: "POST", json: body });
      toast(saved.flag ? `${t("health.saved")} (${saved.label})` : t("health.saved"));
      setUpper("");
      setLower("");
      setPulse("");
      setValue("");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <Segmented
        large
        label={t("nav.health")}
        value={kind}
        onChange={(k) => setKind(k)}
        options={[
          { value: "BLOOD_PRESSURE", label: t("health.bp") },
          { value: "BLOOD_SUGAR", label: t("health.sugar") },
          { value: "WEIGHT", label: t("health.weight") },
        ]}
      />
      {kind === "BLOOD_PRESSURE" ? (
        <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-3">
          <label className="block">
            <span className="mb-1 block text-base font-semibold text-ink-soft">{t("health.upper")}</span>
            <input inputMode="numeric" className={big} value={upper} onChange={(e) => setUpper(e.target.value.replace(/\D/g, ""))} placeholder="130" aria-label={t("health.upper")} />
          </label>
          <span className="pb-4 text-3xl text-stone" aria-hidden>
            /
          </span>
          <label className="block">
            <span className="mb-1 block text-base font-semibold text-ink-soft">{t("health.lower")}</span>
            <input inputMode="numeric" className={big} value={lower} onChange={(e) => setLower(e.target.value.replace(/\D/g, ""))} placeholder="85" aria-label={t("health.lower")} />
          </label>
          <label className="col-span-3 block">
            <span className="mb-1 block text-base font-semibold text-ink-soft">{t("health.pulse")}</span>
            <input inputMode="numeric" className={cx(inputClass, "h-14 text-xl")} value={pulse} onChange={(e) => setPulse(e.target.value.replace(/\D/g, ""))} placeholder="72" />
          </label>
        </div>
      ) : (
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1 block text-base font-semibold text-ink-soft">
              {kind === "WEIGHT" ? `${t("health.weight")} (${t("health.kg")})` : `${t("health.sugar")} (mg/dL)`}
            </span>
            <input inputMode="decimal" className={big} value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ""))} placeholder={kind === "WEIGHT" ? "64.5" : "110"} />
          </label>
          {kind === "BLOOD_SUGAR" && (
            <Segmented
              large
              label={t("health.sugar")}
              value={context}
              onChange={(c) => setContext(c)}
              options={[
                { value: "FASTING", label: t("health.fasting") },
                { value: "AFTER_MEAL", label: t("health.afterMeal") },
                { value: "RANDOM", label: t("health.random") },
              ]}
            />
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-2xl bg-crimson-soft px-4 py-3 text-base font-semibold text-crimson">
          {error}
        </p>
      )}
      <Button size="xl" className="w-full" loading={busy} onClick={save}>
        <HeartPulse className="h-6 w-6" aria-hidden /> {t("health.save")}
      </Button>
    </div>
  );
}

export { UNIT };
