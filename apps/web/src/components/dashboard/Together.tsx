"use client";

import React, { useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, Copy, Home, Lock, MapPin, Phone, Plus, Share2, Trash2, Users } from "lucide-react";
import { FamilyMessages } from "@/components/dor/messages";
import { Avatar, Badge, Button, CallLink, Card, cx, EmptyState, ErrorState, Field, inputClass, LoadingCard, PrivateState, SectionHeader, Segmented, Sheet, useToast } from "@/components/dor/ui";
import { api, errorMessage } from "@/lib/api";
import { ago, firstName, MODULE_LABEL } from "@/lib/format";
import type { Family, LocationInfo, Message, Notification, SharedWithMe, TrustedContact } from "@/lib/types";
import { useFamily, useFamilyResource } from "./context";

// ─── Messages ────────────────────────────────────────────────────

export function MessagesSection() {
  const { familyId, user, refresh } = useFamily();
  const messages = useFamilyResource<Message[]>("/messages?limit=100");
  return (
    <Card className="p-6">
      <SectionHeader title="Family messages" subtitle="Text, voice notes and little moments of presence — shown big and warm on the parent's screen." />
      <FamilyMessages familyId={familyId} meId={user.user_id} messages={messages.data} loading={messages.loading} error={messages.error} onReload={() => { void messages.reload(); refresh(); }} />
    </Card>
  );
}

// ─── Notifications inbox ─────────────────────────────────────────

const SEVERITY_TONE: Record<string, "critical" | "attention" | "neutral"> = { CRITICAL: "critical", IMPORTANT: "attention", INFO: "neutral" };

export function InboxSection({ onRead }: { onRead: () => void }) {
  const { familyId } = useFamily();
  const toast = useToast();
  const inbox = useFamilyResource<Notification[]>("/notifications?limit=60");
  const [only, setOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  // Opening the inbox counts as reading it: the header badge clears, but items that were new
  // when you arrived keep their highlight until you leave, so nothing slips past unseen.
  const [freshIds, setFreshIds] = useState<Set<string>>(() => new Set());
  const marked = useRef(false);
  const isNew = (n: Notification) => !n.is_read || freshIds.has(n.id);
  const list = (inbox.data || []).filter((n) => !only || isNew(n));
  const unread = (inbox.data || []).filter(isNew).length;

  useEffect(() => {
    if (marked.current || !inbox.data) return;
    const ids = inbox.data.filter((n) => !n.is_read).map((n) => n.id);
    marked.current = true;
    if (!ids.length) return;
    queueMicrotask(() => setFreshIds(new Set(ids)));
    api(`/family/${familyId}/notifications/read`, { method: "POST" })
      .then(() => onRead())
      .catch(() => {
        marked.current = false; // try again on the next load
      });
  }, [inbox.data, familyId, onRead]);

  const markAll = async () => {
    setBusy(true);
    try {
      await api(`/family/${familyId}/notifications/read`, { method: "POST" });
      setFreshIds(new Set());
      await inbox.reload();
      onRead();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-6">
      <SectionHeader
        title="Notifications"
        subtitle={unread ? `${unread} new` : "You're all caught up"}
        action={
          <div className="flex gap-2">
            <Button variant={only ? "soft" : "ghost"} size="sm" onClick={() => setOnly((v) => !v)} aria-pressed={only}>
              Unread only
            </Button>
            <Button variant="secondary" size="sm" onClick={markAll} loading={busy} disabled={!unread}>
              <CheckCheck className="h-4 w-4" aria-hidden /> Mark all read
            </Button>
          </div>
        }
      />
      {inbox.loading && !inbox.data ? (
        <LoadingCard lines={4} />
      ) : inbox.error && !inbox.data ? (
        <ErrorState message={inbox.error} onRetry={inbox.reload} />
      ) : !list.length ? (
        <EmptyState icon={<Bell className="h-5 w-5" />} title="Nothing new" body="Missed doses, SOS updates and requests that need you will show up here." />
      ) : (
        <ul className="divide-y divide-linen">
          {list.map((n) => (
            <li key={n.id} className="flex items-start gap-3 py-3.5">
              <span className={cx("mt-2 h-2 w-2 shrink-0 rounded-full", isNew(n) ? "bg-terra" : "bg-transparent")} aria-label={isNew(n) ? "New" : undefined} />
              <div className="min-w-0 flex-1">
                <p className={cx("text-ink", isNew(n) && "font-semibold")}>{n.title}</p>
                {n.body && <p className="text-sm text-stone">{n.body}</p>}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-xs text-stone">{ago(n.created_at)}</span>
                {n.severity !== "INFO" && <Badge tone={SEVERITY_TONE[n.severity] || "neutral"}>{n.severity.toLowerCase()}</Badge>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ─── Parent's home area (geofence) ───────────────────────────────

const RADII = [
  { value: "100", label: "100 m" },
  { value: "200", label: "200 m" },
  { value: "500", label: "500 m" },
] as const;

/**
 * "At home / Away" needs two things: the parent chose to share location from their own phone, and a
 * home area set here. Children can set the area; they can never turn the parent's sharing on.
 */
function HomeAreaCard() {
  const { familyId } = useFamily();
  const toast = useToast();
  const loc = useFamilyResource<LocationInfo>("/location");
  const [radius, setRadius] = useState<"100" | "200" | "500">("200");
  const [busy, setBusy] = useState<string | null>(null);

  if (loc.privacy) {
    return (
      <Card className="p-6">
        <SectionHeader title="Home area" subtitle="Shows whether your parent is at home." />
        <PrivateState message={loc.privacy} />
      </Card>
    );
  }
  const d = loc.data;
  const save = async (key: string, body: Record<string, unknown>) => {
    setBusy(key);
    try {
      await api(`/family/${familyId}/location/home`, { method: "PUT", json: { radius_meters: Number(radius), ...body } });
      toast("Home area saved");
      void loc.reload();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };
  const fromThisDevice = () => {
    if (!navigator.geolocation) return toast("This browser can't share its location", "error");
    setBusy("here");
    navigator.geolocation.getCurrentPosition(
      (pos) => void save("here", { home_lat: pos.coords.latitude, home_lng: pos.coords.longitude }),
      () => {
        setBusy(null);
        toast("Location permission was declined", "error");
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const status = !d
    ? null
    : d.sharing_enabled === false
      ? { tone: "neutral" as const, text: `${firstName(d.parent_name) || "Your parent"} has location sharing off` }
      : !d.geofence?.configured
        ? { tone: "attention" as const, text: "Home area not set yet" }
        : d.status === "HOME"
          ? { tone: "good" as const, text: "At home" }
          : d.status === "AWAY"
            ? { tone: "info" as const, text: `Away from home${d.distance_from_home_m ? ` · about ${d.distance_from_home_m >= 1000 ? `${(d.distance_from_home_m / 1000).toFixed(1)} km` : `${d.distance_from_home_m} m`}` : ""}` }
            : { tone: "neutral" as const, text: "No location yet" };

  return (
    <Card className="p-6">
      <SectionHeader
        title="Home area"
        subtitle="Used only to show “At home” or “Away”. Your parent controls sharing from their own phone and can turn it off any time."
        action={status ? <Badge tone={status.tone}>{status.text}</Badge> : null}
      />
      {loc.loading && !d ? (
        <LoadingCard lines={2} />
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-wider text-stone">Radius</p>
            <Segmented label="Home area radius" value={radius} onChange={setRadius} options={RADII.map((r) => ({ value: r.value, label: r.label }))} />
          </div>
          <Button variant="secondary" loading={busy === "parent"} disabled={!d?.latitude} onClick={() => save("parent", { use_current_location: true })} title={d?.latitude ? undefined : "Needs one location report from your parent's phone"}>
            <Home className="h-4 w-4" aria-hidden /> Use their current location
          </Button>
          <Button variant="ghost" loading={busy === "here"} onClick={fromThisDevice}>
            <MapPin className="h-4 w-4" aria-hidden /> I&apos;m at their home now
          </Button>
          {d?.geofence?.configured && <p className="w-full text-sm text-stone">Current radius: {d.geofence.radius_meters} m</p>}
        </div>
      )}
    </Card>
  );
}

// ─── Family, invitations & trusted contacts ──────────────────────

const RELATIONSHIPS: Record<string, string> = { NEIGHBOR: "Neighbour", LOCAL_DOCTOR: "Local doctor", DRIVER: "Driver", RELATIVE: "Relative" };

export function FamilySection() {
  const { familyId, members, user, refresh } = useFamily();
  const toast = useToast();
  const family = useFamilyResource<Family>("");
  const contacts = useFamilyResource<TrustedContact[]>("/trusted-contacts");
  const [addOpen, setAddOpen] = useState(false);
  const [removing, setRemoving] = useState<TrustedContact | null>(null);
  const [busy, setBusy] = useState(false);
  const code = family.data?.invite_code;
  const inviteText = code ? `Join ${family.data?.name || "our family"} on DOR so we can look after each other together. Sign in to DOR, choose “Join a family” and enter code ${code}.` : "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code || "");
      toast("Invite code copied");
    } catch {
      toast(`Invite code: ${code}`, "info");
    }
  };
  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: "Join our family on DOR", text: inviteText });
      } catch {
        /* cancelled */
      }
    } else {
      await navigator.clipboard.writeText(inviteText).catch(() => undefined);
      toast("Invitation message copied — paste it into WhatsApp or SMS");
    }
  };

  const removeContact = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await api(`/family/${familyId}/trusted-contacts/${removing.id}`, { method: "DELETE" });
      toast(`${removing.name} removed`);
      setRemoving(null);
      refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <HomeAreaCard />
      <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <Card className="overflow-hidden">
          <div className="bg-gradient-to-br from-terra to-terra-deep px-6 py-6 text-white">
            <p className="text-sm text-white/75">Invite family</p>
            <p className="mt-1 font-display text-2xl font-semibold">{family.data?.name || "Your family"}</p>
            {family.data?.city && <p className="text-white/75">{family.data.city}</p>}
          </div>
          <div className="space-y-4 px-6 py-6">
            <p className="text-sm text-ink-soft">Anyone with this code can join as a member after signing in. Share it only with family.</p>
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-terra/40 bg-terra-soft/40 px-5 py-4">
              <span className="font-display text-3xl font-semibold tracking-widest text-terra-deep" data-testid="invite-code">
                {code || "······"}
              </span>
              <Button variant="secondary" size="sm" onClick={copy} disabled={!code}>
                <Copy className="h-4 w-4" aria-hidden /> Copy
              </Button>
            </div>
            <Button className="w-full" onClick={share} disabled={!code}>
              <Share2 className="h-4 w-4" aria-hidden /> Share invitation
            </Button>
          </div>
        </Card>

        <Card className="p-6">
          <SectionHeader title="Members" subtitle={`${members.length} people in this family`} />
          {!members.length ? (
            <LoadingCard lines={3} />
          ) : (
            <ul className="divide-y divide-linen">
              {members.map((m) => (
                <li key={m.user_id} className="flex items-center gap-3 py-3">
                  <Avatar name={m.name} tone={m.role === "PARENT" ? "ink" : "brand"} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">
                      {m.name} {m.user_id === user.user_id && <span className="font-normal text-stone">(you)</span>}
                    </span>
                    <span className="text-sm text-stone">{m.phone}</span>
                  </span>
                  <Badge tone={m.role === "PARENT" ? "brand" : "info"}>{m.role === "PARENT" ? "Parent" : "Child"}</Badge>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-xs text-stone">Parents decide what each member can see in their Privacy Centre.</p>
        </Card>
      </div>

      <Card className="p-6">
        <SectionHeader
          title="Trusted contacts"
          subtitle="People near your parent who can step in. SOS contacts can be assigned as responders."
          action={
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden /> Add contact
            </Button>
          }
        />
        {contacts.loading && !contacts.data ? (
          <LoadingCard lines={3} />
        ) : !contacts.data?.length ? (
          <EmptyState icon={<Users className="h-5 w-5" />} title="No trusted contacts yet" body="Add a neighbour, a local doctor or a driver who can help in person." />
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {contacts.data.map((c) => (
              <li key={c.id} className="flex items-center gap-3 rounded-3xl border border-linen p-4">
                <Avatar name={c.name} tone="sage" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                    {c.name} {c.can_receive_sos && <Badge tone="critical">SOS responder</Badge>}
                  </span>
                  <span className="text-sm text-stone">
                    {RELATIONSHIPS[c.relationship] || c.relationship} · {c.phone}
                  </span>
                </span>
                <CallLink phone={c.phone} showNumber={false} ariaLabel={`Call ${c.name}`} className="grid h-9 w-9 place-items-center rounded-xl bg-sand text-ink">
                  <Phone className="h-4 w-4" aria-hidden />
                </CallLink>
                <button onClick={() => setRemoving(c)} className="grid h-9 w-9 place-items-center rounded-xl text-stone hover:bg-crimson-soft hover:text-crimson" aria-label={`Remove ${c.name}`}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {addOpen && <ContactSheet onClose={() => setAddOpen(false)} onSaved={() => { setAddOpen(false); refresh(); }} />}
      <Sheet
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.name}?`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)}>
              Keep
            </Button>
            <Button variant="danger" loading={busy} onClick={removeContact}>
              Remove
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-soft">They will no longer be offered as an SOS responder.</p>
      </Sheet>
    </div>
  );
}

function ContactSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { familyId } = useFamily();
  const toast = useToast();
  const [form, setForm] = useState({ name: "", phone: "", relationship: "NEIGHBOR", can_receive_sos: true, address: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (form.name.trim().length < 2) return setError("Name is required.");
    if (!/^\+?\d[\d\s-]{8,}$/.test(form.phone.trim())) return setError("Enter a valid phone number.");
    setBusy(true);
    setError(null);
    try {
      await api(`/family/${familyId}/trusted-contacts`, { method: "POST", json: { ...form, address: form.address || null } });
      toast(`${form.name} added`);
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
      title="Add a trusted contact"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Add contact
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name">{(id) => <input id={id} className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        <Field label="Phone">{(id) => <input id={id} inputMode="tel" className={inputClass} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />}</Field>
        <Field label="Relationship">
          {(id) => (
            <select id={id} className={inputClass} value={form.relationship} onChange={(e) => setForm({ ...form, relationship: e.target.value })}>
              {Object.entries(RELATIONSHIPS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Address (optional)">{(id) => <input id={id} className={inputClass} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />}</Field>
        <label className="flex items-center gap-3 sm:col-span-2">
          <input type="checkbox" className="h-5 w-5 accent-[#c4553b]" checked={form.can_receive_sos} onChange={(e) => setForm({ ...form, can_receive_sos: e.target.checked })} />
          <span className="text-sm font-medium text-ink">Can be an SOS responder (gets an SMS when an SMS provider is configured)</span>
        </label>
      </div>
      {error && <div className="mt-4"><ErrorState message={error} compact /></div>}
    </Sheet>
  );
}

// ─── Privacy (what parents share with me) ────────────────────────

export function PrivacySection() {
  const shared = useFamilyResource<SharedWithMe[]>("/privacy/shared-with-me");
  return (
    <Card className="p-6">
      <SectionHeader title="What's shared with you" subtitle="Parents control this in their Privacy Centre. DOR enforces it on the server — not just in the app." />
      {shared.loading && !shared.data ? (
        <LoadingCard lines={4} />
      ) : shared.error && !shared.data ? (
        <ErrorState message={shared.error} onRetry={shared.reload} />
      ) : !shared.data?.length ? (
        <EmptyState icon={<Lock className="h-5 w-5" />} title="No parents in this family yet" />
      ) : (
        <div className="space-y-6">
          {shared.data.map((g) => (
            <div key={g.grantor_id}>
              <p className="mb-3 font-semibold text-ink">{g.grantor_name}</p>
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {g.permissions.map((p) => {
                  const state = p.is_paused ? { label: "Paused", tone: "attention" as const } : !p.can_view ? { label: "Not shared", tone: "neutral" as const } : p.can_edit ? { label: "Can view & update", tone: "good" as const } : { label: "View only", tone: "info" as const };
                  return (
                    <li key={p.module} className="rounded-2xl border border-linen px-4 py-3">
                      <p className="flex items-center justify-between gap-2 font-semibold text-ink">
                        {MODULE_LABEL[p.module]?.label || p.module} <Badge tone={state.tone}>{state.label}</Badge>
                      </p>
                      <p className="text-xs text-stone">{MODULE_LABEL[p.module]?.detail}</p>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
