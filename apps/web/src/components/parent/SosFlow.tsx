"use client";

import React, { useState, useRef } from "react";
import { Flame, HeartPulse, MapPin, PersonStanding, Phone, ShieldAlert, ShieldQuestion } from "lucide-react";
import { Button, CallLink, cx, ErrorState, Sheet, Toggle, useToast } from "@/components/dor/ui";
import { api, errorMessage } from "@/lib/api";

const CATEGORIES = [
  { key: "MEDICAL", label: "I feel unwell", icon: HeartPulse },
  { key: "FALL", label: "I fell", icon: PersonStanding },
  { key: "SECURITY", label: "I feel unsafe", icon: ShieldAlert },
  { key: "FIRE", label: "Fire or gas", icon: Flame },
  { key: "OTHER", label: "Something else", icon: ShieldQuestion },
] as const;

function currentPosition(): Promise<{ latitude: number; longitude: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 },
    );
  });
}

/** Big, calm, two-step SOS: what's wrong → share location? → send. Tracking happens on the home screen. */
export function SosFlow({ familyId, open, onClose, onSent }: { familyId: string; open: boolean; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const [category, setCategory] = useState<string | null>(null);
  const [share, setShare] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false); // closes the double-tap window before `sending` re-renders

  const reset = () => {
    setCategory(null);
    setError(null);
    setSending(false);
  };

  const send = async () => {
    if (!category || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setError(null);
    try {
      const pos = share ? await currentPosition() : null;
      const res = await api<{ message: string; duplicate: boolean }>(`/family/${familyId}/sos`, {
        method: "POST",
        json: { category, share_location: share, latitude: pos?.latitude, longitude: pos?.longitude, source: "WEB" },
        timeoutMs: 15000,
      });
      toast(res.message);
      reset();
      onSent();
      onClose();
    } catch (err) {
      setError(`${errorMessage(err)} If you're in danger, call 112 now.`);
      setSending(false);
    } finally {
      inFlight.current = false;
    }
  };

  return (
    <Sheet
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      tone="critical"
      size="lg"
      title={category ? "Send SOS to your family?" : "What's happening?"}
      description="Your family and trusted contacts are alerted. DOR does not call an ambulance — in danger, call 112."
      footer={
        category ? (
          <>
            <Button variant="ghost" size="lg" onClick={() => setCategory(null)} disabled={sending}>
              Back
            </Button>
            <CallLink phone="112" showNumber={false} className="inline-flex h-14 items-center gap-2 rounded-2xl px-5 text-lg font-semibold text-crimson underline-offset-4 hover:underline">
              <Phone className="h-5 w-5" aria-hidden /> Call 112
            </CallLink>
            <Button variant="danger" size="xl" loading={sending} onClick={send}>
              <ShieldAlert className="h-6 w-6" aria-hidden /> Send SOS now
            </Button>
          </>
        ) : undefined
      }
    >
      {!category ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {CATEGORIES.map((c) => (
            <button
              key={c.key}
              onClick={() => setCategory(c.key)}
              className={cx("flex items-center gap-4 rounded-3xl border-2 border-linen bg-white px-5 py-5 text-left text-xl font-semibold text-ink transition hover:border-crimson/50 hover:bg-crimson-soft/40")}
            >
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-crimson-soft text-crimson">
                <c.icon className="h-7 w-7" aria-hidden />
              </span>
              {c.label}
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-5">
          <p className="rounded-3xl bg-crimson-soft/60 px-5 py-4 text-xl font-semibold text-crimson">{CATEGORIES.find((c) => c.key === category)?.label}</p>
          <div className="rounded-3xl border border-linen p-5">
            <Toggle
              large
              checked={share}
              onChange={setShare}
              label="Share my location"
              description={
                <span className="inline-flex items-start gap-1.5">
                  <MapPin className="mt-1 h-4 w-4 shrink-0" aria-hidden />
                  {share ? "Your family sees where you are, to send help. Your browser may ask permission." : "Your location will not be shared with this SOS."}
                </span>
              }
            />
          </div>
          {error && <ErrorState message={error} />}
        </div>
      )}
    </Sheet>
  );
}
