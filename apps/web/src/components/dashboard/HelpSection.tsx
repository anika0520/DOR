"use client";

import React, { useState } from "react";
import { BadgeCheck, HandHelping, Phone, Plus, UserPlus } from "lucide-react";
import { RequestCard } from "@/components/dor/care";
import { Badge, Button, CallLink, Card, cx, EmptyState, ErrorState, Field, inputClass, LoadingCard, PrivateState, SectionHeader, Segmented, Sheet, useToast } from "@/components/dor/ui";
import { api, errorMessage } from "@/lib/api";
import { SERVICE_EMOJI, SERVICE_LABEL } from "@/lib/format";
import type { Provider, ServiceRequest } from "@/lib/types";
import { useFamily, useFamilyResource } from "./context";

const TYPES = Object.keys(SERVICE_LABEL);

export function HelpSection() {
  const { familyId, user, refresh } = useFamily();
  const requests = useFamilyResource<ServiceRequest[]>("/service-requests");
  const providers = useFamilyResource<Provider[]>("/providers?include_inactive=true");
  const [filter, setFilter] = useState<"open" | "done" | "all">("open");
  const [newOpen, setNewOpen] = useState(false);
  const [providerOpen, setProviderOpen] = useState(false);

  if (requests.privacy) {
    return (
      <Card className="p-6">
        <SectionHeader title="Home help" />
        <PrivateState message={requests.privacy} />
      </Card>
    );
  }

  const list = (requests.data || []).filter((r) =>
    filter === "all" ? true : filter === "open" ? ["PENDING", "ASSIGNED", "IN_PROGRESS", "COMPLETED"].includes(r.status) : ["CONFIRMED", "PAID", "CANCELLED"].includes(r.status),
  );

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <SectionHeader
          title="Assistance requests"
          subtitle="From request to confirmed done — the parent always confirms the job was actually finished."
          action={
            <Button size="sm" onClick={() => setNewOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden /> New request
            </Button>
          }
        />
        <div className="mb-4">
          <Segmented label="Filter requests" value={filter} onChange={setFilter} options={[{ value: "open", label: "Open" }, { value: "done", label: "Finished" }, { value: "all", label: "All" }]} />
        </div>
        {requests.loading && !requests.data ? (
          <LoadingCard lines={3} />
        ) : requests.error && !requests.data ? (
          <ErrorState message={requests.error} onRetry={requests.reload} />
        ) : !list.length ? (
          <EmptyState icon={<HandHelping className="h-5 w-5" />} title={filter === "open" ? "Nothing pending" : "No requests here"} body="Medicine delivery, a plumber, a ride to the clinic — request it here or by asking DOR." />
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {list.map((r) => (
              <RequestCard key={r.id} req={r} familyId={familyId} viewer="child" viewerId={user.user_id} onChanged={refresh} />
            ))}
          </div>
        )}
      </Card>

      <Card className="p-6">
        <SectionHeader
          title="Trusted providers"
          subtitle="Your family's own list. Mark someone verified only after you've checked them yourself."
          action={
            <Button variant="secondary" size="sm" onClick={() => setProviderOpen(true)}>
              <UserPlus className="h-4 w-4" aria-hidden /> Add provider
            </Button>
          }
        />
        {providers.privacy ? (
          <PrivateState message={providers.privacy} />
        ) : !providers.data?.length ? (
          <p className="text-sm text-stone">No providers yet.</p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {providers.data.map((p) => (
              <ProviderRow key={p.id} provider={p} onChanged={refresh} />
            ))}
          </ul>
        )}
      </Card>

      {newOpen && <NewRequestSheet onClose={() => setNewOpen(false)} onSaved={() => { setNewOpen(false); refresh(); }} />}
      {providerOpen && <ProviderSheet onClose={() => setProviderOpen(false)} onSaved={() => { setProviderOpen(false); refresh(); }} />}
    </div>
  );
}

function ProviderRow({ provider: p, onChanged }: { provider: Provider; onChanged: () => void }) {
  const { familyId } = useFamily();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const patch = async (key: string, body: Record<string, unknown>, msg: string) => {
    setBusy(key);
    try {
      await api(`/family/${familyId}/providers/${p.id}`, { method: "PATCH", json: body });
      toast(msg);
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };
  return (
    <li className={cx("rounded-3xl border border-linen p-4", !p.is_active && "opacity-60")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
            {p.name}
            {p.is_verified ? (
              <Badge tone="good">
                <BadgeCheck className="h-3 w-3" aria-hidden /> Verified by family
              </Badge>
            ) : (
              <Badge tone="attention">Not verified</Badge>
            )}
            {!p.is_active && <Badge>Inactive</Badge>}
          </p>
          <p className="text-sm text-stone">
            {p.categories.map((c) => `${SERVICE_EMOJI[c] || ""} ${SERVICE_LABEL[c] || c}`).join(" · ")}
            {p.area ? ` · ${p.area}` : ""}
          </p>
        </div>
        <CallLink phone={p.phone} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-sand px-3 py-1.5 text-sm font-semibold text-ink">
          <Phone className="h-4 w-4" aria-hidden /> Call
        </CallLink>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" loading={busy === "verify"} onClick={() => patch("verify", { is_verified: !p.is_verified }, p.is_verified ? "Verification removed" : `${p.name} marked as verified`)}>
          {p.is_verified ? "Remove verification" : "I've verified them"}
        </Button>
        <Button size="sm" variant="ghost" loading={busy === "active"} onClick={() => patch("active", { is_active: !p.is_active }, p.is_active ? "Provider deactivated" : "Provider reactivated")}>
          {p.is_active ? "Deactivate" : "Reactivate"}
        </Button>
      </div>
    </li>
  );
}

function NewRequestSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { familyId } = useFamily();
  const toast = useToast();
  const [form, setForm] = useState({ service_type: "MEDICINE_DELIVERY", title: "", description: "", preferred_time: "", address: "", cost: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isBill = form.service_type === "ELECTRICITY_BILL";

  const save = async () => {
    if (!form.title.trim() && !form.description.trim()) return setError("Say briefly what's needed.");
    const cost = form.cost ? Number(form.cost) : 0;
    if (Number.isNaN(cost) || cost < 0) return setError("Amount must be a number.");
    if (isBill && !cost) return setError("Enter the bill amount.");
    setBusy(true);
    setError(null);
    try {
      await api(`/family/${familyId}/service-requests`, {
        method: "POST",
        json: {
          service_type: form.service_type,
          title: form.title.trim() || null,
          description: form.description.trim() || null,
          preferred_time: form.preferred_time.trim() || null,
          address: form.address.trim() || null,
          cost,
        },
      });
      toast("Request created — the family can see it now");
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Ask for help at home"
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Create request
          </Button>
        </>
      }
    >
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-ink">What kind of help?</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {TYPES.map((t) => (
            <label key={t} className={cx("cursor-pointer rounded-2xl border px-3 py-2.5 text-sm", form.service_type === t ? "border-terra bg-terra-soft/40 font-semibold text-ink" : "border-linen text-ink-soft hover:bg-cream")}>
              <input type="radio" name="service" className="sr-only" checked={form.service_type === t} onChange={() => setForm({ ...form, service_type: t })} />
              <span className="mr-1" aria-hidden>{SERVICE_EMOJI[t]}</span>
              {SERVICE_LABEL[t]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <Field label="Title">{(id) => <input id={id} className={inputClass} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={isBill ? "Electricity bill — December" : "Refill BP medicines"} />}</Field>
        <Field label="Preferred time">{(id) => <input id={id} className={inputClass} value={form.preferred_time} onChange={(e) => setForm({ ...form, preferred_time: e.target.value })} placeholder="Today after 5 PM" />}</Field>
        <div className="sm:col-span-2">
          <Field label="Details">{(id) => <textarea id={id} rows={2} className={inputClass} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}</Field>
        </div>
        <Field label="Address (optional)">{(id) => <input id={id} className={inputClass} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />}</Field>
        <Field label={isBill ? "Bill amount (₹)" : "Agreed cost (₹, optional)"}>{(id) => <input id={id} inputMode="decimal" className={inputClass} value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />}</Field>
      </div>
      {error && <div className="mt-4"><ErrorState message={error} compact /></div>}
    </Sheet>
  );
}

function ProviderSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { familyId } = useFamily();
  const toast = useToast();
  const [form, setForm] = useState({ name: "", phone: "", area: "", notes: "" });
  const [cats, setCats] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (form.name.trim().length < 2) return setError("Name is required.");
    if (!/^\+?\d[\d\s-]{8,}$/.test(form.phone.trim())) return setError("Enter a valid phone number.");
    if (!cats.length) return setError("Pick at least one kind of help they offer.");
    setBusy(true);
    setError(null);
    try {
      await api(`/family/${familyId}/providers`, { method: "POST", json: { ...form, categories: cats, area: form.area || null, notes: form.notes || null } });
      toast(`${form.name} added to your providers`);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Add a trusted provider"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Add provider
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name">{(id) => <input id={id} className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        <Field label="Phone">{(id) => <input id={id} inputMode="tel" className={inputClass} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />}</Field>
        <Field label="Area">{(id) => <input id={id} className={inputClass} value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} placeholder="Saheed Nagar" />}</Field>
        <Field label="Notes">{(id) => <input id={id} className={inputClass} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />}</Field>
      </div>
      <fieldset className="mt-4">
        <legend className="mb-2 text-sm font-semibold text-ink">Offers</legend>
        <div className="flex flex-wrap gap-2">
          {TYPES.filter((t) => t !== "ELECTRICITY_BILL").map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={cats.includes(t)}
              onClick={() => setCats((c) => (c.includes(t) ? c.filter((x) => x !== t) : [...c, t]))}
              className={cx("rounded-full border px-3 py-1.5 text-sm font-semibold", cats.includes(t) ? "border-terra bg-terra-soft text-terra-deep" : "border-linen text-ink-soft")}
            >
              {SERVICE_LABEL[t]}
            </button>
          ))}
        </div>
      </fieldset>
      {error && <div className="mt-4"><ErrorState message={error} compact /></div>}
    </Sheet>
  );
}
