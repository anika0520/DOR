"use client";

import React, { useState } from "react";
import { CheckCircle2, IndianRupee, Phone, ReceiptText, ShieldCheck, Wallet } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { ago, firstName, SERVICE_EMOJI, SERVICE_LABEL } from "@/lib/format";
import type { HelpersToday, ServiceRequest } from "@/lib/types";
import { startPayment } from "./care";
import { Avatar, Badge, Button, CallLink, cx, Field, inputClass, Sheet, useToast } from "./ui";

type T = (key: string, vars?: Record<string, string | number>) => string;

/** Parent Mode: one big card per helper expected today, with their phone and a green "Work is done". */
export function WhosComing({ familyId, data, t, onChanged }: { familyId: string; data: HelpersToday | null; t: T; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const coming = data?.coming || [];

  const done = async (id: string) => {
    setBusy(id);
    try {
      await api(`/family/${familyId}/service-requests/${id}/done`, { method: "POST" });
      toast(t("help.doneToast"));
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="whos-coming">
      <h2 id="whos-coming" className="mb-4 font-display text-2xl font-semibold text-ink">
        {t("help.whosComing")}
      </h2>
      {!coming.length ? (
        <p className="rounded-3xl bg-sand px-5 py-4 text-lg text-stone">{t("help.noOne")}</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {coming.map((c) => (
            <article key={c.request_id} className="flex flex-col gap-4 rounded-[2rem] border border-linen bg-white p-6 shadow-card">
              <div className="flex items-center gap-4">
                <span className="grid h-20 w-20 shrink-0 place-items-center rounded-full bg-terra-soft text-3xl font-bold text-terra-deep" aria-hidden>
                  {(c.helper_name || "?")
                    .split(/\s+/)
                    .map((p) => p[0])
                    .slice(0, 2)
                    .join("")
                    .toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="text-2xl font-semibold text-ink">{c.helper_name || SERVICE_LABEL[c.service_type]}</p>
                  <p className="text-lg text-stone">
                    {SERVICE_EMOJI[c.service_type]} {c.title}
                    {c.preferred_time ? ` · ${c.preferred_time}` : ""}
                  </p>
                  {c.verified && (
                    <span className="mt-1 inline-flex items-center gap-1 text-sm font-semibold text-sage">
                      <ShieldCheck className="h-4 w-4" aria-hidden /> Verified by family
                    </span>
                  )}
                </div>
              </div>
              {c.helper_phone && (
                <CallLink
                  phone={c.helper_phone}
                  numberClassName="text-xl font-semibold tabular-nums"
                  className="inline-flex h-14 items-center justify-center gap-3 rounded-2xl border-2 border-linen text-lg font-semibold text-ink hover:border-terra/40"
                >
                  <Phone className="h-6 w-6" aria-hidden /> {t("help.call")}
                </CallLink>
              )}
              {c.awaiting_confirmation && <p className="text-base font-semibold text-terra-deep">{t("help.waitingConfirm")}</p>}
              <button
                onClick={() => done(c.request_id)}
                disabled={busy === c.request_id}
                className="inline-flex h-20 w-full items-center justify-center gap-3 rounded-[1.6rem] bg-sage text-2xl font-bold text-white shadow-[0_10px_24px_-12px_rgb(63_122_85/0.9)] hover:bg-[#336648] disabled:opacity-60"
              >
                <CheckCircle2 className="h-8 w-8" aria-hidden /> {busy === c.request_id ? "…" : t("help.workDone")}
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

/** Parent Mode: unpaid bills with a single "Pay this bill for me" button, plus a way to add one. */
export function BillsForParent({ familyId, data, t, onChanged }: { familyId: string; data: HelpersToday | null; t: T; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const bills = data?.bills || [];

  const ask = async (id: string) => {
    setBusy(id);
    try {
      await api(`/family/${familyId}/service-requests/${id}/request-payment`, { method: "POST", json: {} });
      toast(t("help.sent"));
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const create = async () => {
    const value = Number(amount);
    if (title.trim().length < 2) return setError(t("help.billName"));
    if (!(value > 0)) return setError(t("help.amount"));
    setError(null);
    setBusy("new");
    try {
      await api(`/family/${familyId}/payment-requests`, { method: "POST", json: { title: title.trim(), amount: value, note: note.trim() || null } });
      toast(t("help.sent"));
      setNewOpen(false);
      setTitle("");
      setAmount("");
      setNote("");
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="bills">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="bills" className="font-display text-2xl font-semibold text-ink">
          {t("help.bills")}
        </h2>
        <Button variant="secondary" size="lg" onClick={() => setNewOpen(true)}>
          <ReceiptText className="h-5 w-5" aria-hidden /> {t("help.newBill")}
        </Button>
      </div>
      {bills.length > 0 && (
        <ul className="space-y-3">
          {bills.map((b) => (
            <li key={b.request_id} className="flex flex-wrap items-center gap-4 rounded-3xl border border-linen bg-white p-5 shadow-card">
              <span className="grid h-14 w-14 place-items-center rounded-2xl bg-amber-soft text-amber">
                <IndianRupee className="h-7 w-7" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xl font-semibold text-ink">{b.title}</span>
                <span className="text-lg text-stone">
                  ₹{b.amount.toLocaleString("en-IN")}
                  {b.payment_requested_at ? ` · ${t("help.asked", { time: ago(b.payment_requested_at) })}` : ""}
                </span>
              </span>
              {!b.payment_requested_at && (
                <Button size="lg" loading={busy === b.request_id} onClick={() => ask(b.request_id)}>
                  <Wallet className="h-5 w-5" aria-hidden /> {t("help.payForMe")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Sheet
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title={t("help.newBill")}
        footer={
          <>
            <Button variant="ghost" size="lg" onClick={() => setNewOpen(false)}>
              {t("cancel")}
            </Button>
            <Button size="lg" loading={busy === "new"} onClick={create}>
              {t("help.send")}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label={t("help.billName")}>{(id) => <input id={id} className={cx(inputClass, "text-lg")} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Water bill" />}</Field>
          <Field label={t("help.amount")}>
            {(id) => <input id={id} inputMode="decimal" className={cx(inputClass, "text-2xl tabular-nums")} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} placeholder="640" />}
          </Field>
          <Field label={t("help.note")}>{(id) => <input id={id} className={cx(inputClass, "text-lg")} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          {error && (
            <p role="alert" className="text-base font-semibold text-crimson">
              {error}
            </p>
          )}
        </div>
      </Sheet>
    </section>
  );
}

/** Child dashboard: a parent asked for a bill to be paid — one tap opens checkout (UPI via Razorpay, or demo). */
export function PayRequestsBanner({ familyId, requests, names, onPaid }: { familyId: string; requests: ServiceRequest[]; names: Record<string, string>; onPaid: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const asks = requests.filter((r) => r.payment_requested_at && !["PAID", "CANCELLED"].includes(r.status) && r.cost > 0);
  if (!asks.length) return null;

  const pay = async (r: ServiceRequest) => {
    setBusy(r.id);
    try {
      const mode = await startPayment(familyId, r.id, r.title || "DOR bill");
      toast(mode === "demo" ? "Paid (demo payment — no money moved)" : "Payment confirmed");
      onPaid();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3">
      {asks.map((r) => (
        <div key={r.id} role="status" className="flex flex-wrap items-center gap-4 rounded-3xl border border-amber/30 bg-amber-soft px-5 py-4">
          <Avatar name={names[r.payment_requested_by || ""] || "Parent"} size="md" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-ink">
              {firstName(names[r.payment_requested_by || ""] || "Your parent")} asked you to pay {r.title}
            </p>
            <p className="text-sm text-ink-soft">
              ₹{r.cost.toLocaleString("en-IN")} · {ago(r.payment_requested_at!)}
              {r.description ? ` · ${r.description}` : ""}
            </p>
          </div>
          <Badge tone="attention">Waiting for you</Badge>
          <Button loading={busy === r.id} onClick={() => pay(r)}>
            <Wallet className="h-4 w-4" aria-hidden /> Pay ₹{r.cost.toLocaleString("en-IN")}
          </Button>
        </div>
      ))}
    </div>
  );
}
