"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Check, Mic, Pause, Play, RotateCcw, ShieldCheck, Sparkles, Square, Trash2, Volume2 } from "lucide-react";
import { api, apiFetch, errorMessage } from "@/lib/api";
import type { ReminderCategory, VoiceCapabilities, VoiceClip, VoicePlanItem, VoiceProfile } from "@/lib/types";
import { Badge, Button, Card, cx, Field, inputClass, Sheet, useToast } from "./ui";

export const CATEGORY_COPY: Record<ReminderCategory, { label: string; emoji: string; example: string }> = {
  MEDICATION: { label: "Medicine reminders", emoji: "💊", example: "Maa, it's time for your evening medicine. Please take it!" },
  APPOINTMENT: { label: "Doctor appointments", emoji: "🩺", example: "Maa, you have a doctor's appointment coming up." },
  FAMILY_REMINDER: { label: "Family reminders", emoji: "💛", example: "Maa, here's a little reminder from all of us." },
  CHECK_IN: { label: "Daily check-in", emoji: "🌤️", example: "Maa, how are you feeling today?" },
};
export const CATEGORIES: ReminderCategory[] = ["MEDICATION", "APPOINTMENT", "FAMILY_REMINDER", "CHECK_IN"];

// ─── Recording ───────────────────────────────────────────────────

type RecState = "idle" | "requesting" | "recording" | "recorded" | "error";
const MAX_SECONDS = 20;

function pickMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t));
}

export function useRecorder() {
  const [state, setState] = useState<RecState>("idle");
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const cleanup = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  useEffect(() => () => cleanup(), [cleanup]);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  const stop = useCallback(() => {
    if (rec.current && rec.current.state !== "inactive") rec.current.stop();
  }, []);

  const start = useCallback(async () => {
    setError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setState("error");
      setError("Recording isn't supported in this browser. Please use the DOR phone app or a recent Chrome, Edge or Safari.");
      return;
    }
    setState("requesting");
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      setState("error");
      setError("Microphone permission was denied. Allow the microphone in your browser settings to record.");
      return;
    }
    const mime = pickMime();
    const chunks: BlobPart[] = [];
    const recorder = new MediaRecorder(stream.current, mime ? { mimeType: mime } : undefined);
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      cleanup();
      const result = new Blob(chunks, { type: recorder.mimeType || mime || "audio/webm" });
      if (!result.size) {
        setState("error");
        setError("Nothing was recorded. Please try again.");
        return;
      }
      setBlob(result);
      setUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(result);
      });
      setState("recorded");
    };
    rec.current = recorder;
    recorder.start();
    setSeconds(0);
    setState("recording");
    const started = Date.now();
    timer.current = setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS) recorder.stop();
    }, 250);
  }, [cleanup]);

  const reset = useCallback(() => {
    cleanup();
    setBlob(null);
    setUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setSeconds(0);
    setState("idle");
    setError(null);
  }, [cleanup]);

  return { state, blob, url, seconds, error, start, stop, reset };
}

// ─── Playback ────────────────────────────────────────────────────

const blobCache = new Map<string, string>();

async function authedAudioUrl(path: string): Promise<string> {
  const hit = blobCache.get(path);
  if (hit) return hit;
  const res = await apiFetch(path);
  if (!res.ok) throw new Error(res.status === 403 ? "Only the voice owner and parents can listen" : res.status === 410 ? "This voice was withdrawn" : "Couldn't load the recording");
  const url = URL.createObjectURL(await res.blob());
  blobCache.set(path, url);
  return url;
}

export function speakWithPhone(text: string, lang = "en-IN"): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !text) return resolve();
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = 0.92;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.speak(u);
  });
}

function playUrl(audio: HTMLAudioElement, src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    audio.src = src;
    audio.onended = () => resolve();
    audio.onerror = () => reject(new Error("Playback failed"));
    audio.play().catch(reject);
  });
}

export function ClipPlay({ url, label = "Play", large }: { url: string; label?: string; large?: boolean }) {
  const toast = useToast();
  const audio = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "playing">("idle");

  const toggle = async () => {
    if (state === "playing") {
      audio.current?.pause();
      setState("idle");
      return;
    }
    try {
      setState("loading");
      const src = url.startsWith("blob:") ? url : await authedAudioUrl(url);
      audio.current = audio.current || new Audio();
      setState("playing");
      await playUrl(audio.current, src);
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setState("idle");
    }
  };

  useEffect(() => () => audio.current?.pause(), []);

  return (
    <Button variant="secondary" size={large ? "lg" : "sm"} onClick={toggle} loading={state === "loading"} aria-label={`${state === "playing" ? "Stop" : label}`}>
      {state === "playing" ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
      {state === "playing" ? "Stop" : label}
    </Button>
  );
}

// Short alarm tones synthesised in the browser for previews (the phone app ships the real files).
export function playTone(tone: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") return resolve();
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return resolve();
    const ctx = new Ctx();
    const notes: Array<[number, number, number]> =
      tone === "BELL"
        ? [[880, 0, 0.9], [660, 0.35, 0.9], [880, 0.7, 1.1]]
        : tone === "SOFT"
          ? [[523, 0, 0.7], [659, 0.45, 0.9]]
          : [[784, 0, 0.45], [988, 0.2, 0.45], [1175, 0.4, 0.8]];
    notes.forEach(([freq, at, len]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = tone === "BELL" ? "triangle" : "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + len);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + at);
      osc.stop(ctx.currentTime + at + len + 0.05);
    });
    setTimeout(() => {
      void ctx.close();
      resolve();
    }, 1600);
  });
}

/** Plays a reminder exactly as the phone would: tone → familiar recorded phrase → phone voice for details. */
export function ReminderPreview({ item, familyId, tone, large }: { item: VoicePlanItem; familyId: string; tone: string; large?: boolean }) {
  const toast = useToast();
  const [step, setStep] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  const run = async () => {
    try {
      setStep("Alarm tone");
      await playTone(tone);
      if (item.speech.mode === "SYNTHESIZED") {
        setStep(`${item.speech.profile_name}'s custom voice`);
        const res = await apiFetch(`/family/${familyId}/voice/alarm-plan/render`, { method: "POST", body: JSON.stringify({ key: item.key }) });
        if (!res.ok) throw new Error("Couldn't render the custom voice");
        audio.current = audio.current || new Audio();
        await playUrl(audio.current, URL.createObjectURL(await res.blob()));
      } else if (item.speech.mode === "RECORDED" && item.speech.phrase_clip_id) {
        setStep(`${item.speech.profile_name}'s recorded voice`);
        const src = await authedAudioUrl(`/family/${familyId}/voice/clips/${item.speech.phrase_clip_id}/audio`);
        audio.current = audio.current || new Audio();
        await playUrl(audio.current, src);
        setStep("Phone voice reads the details");
        await speakWithPhone(item.speech.device_speech_text || "");
      } else {
        setStep("Phone voice");
        await speakWithPhone(item.speech.device_speech_text || item.body);
      }
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setStep(null);
    }
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button variant="soft" size={large ? "md" : "sm"} onClick={run} disabled={Boolean(step)}>
        <Volume2 className="h-4 w-4" aria-hidden /> {step ? "Playing…" : "Hear it"}
      </Button>
      {step && <span className="text-xs font-semibold text-stone" aria-live="polite">{step}</span>}
    </span>
  );
}

export function VoiceModeBadge({ item }: { item: VoicePlanItem }) {
  if (item.speech.mode === "RECORDED") {
    return (
      <Badge tone="brand">
        <Mic className="h-3 w-3" aria-hidden /> {item.speech.profile_name}&apos;s voice · details by phone voice
      </Badge>
    );
  }
  if (item.speech.mode === "SYNTHESIZED") {
    return (
      <Badge tone="brand">
        <Sparkles className="h-3 w-3" aria-hidden /> {item.speech.profile_name}&apos;s consented custom voice
      </Badge>
    );
  }
  return (
    <Badge tone="neutral">
      <Bell className="h-3 w-3" aria-hidden /> Standard alarm · phone voice
    </Badge>
  );
}

// ─── Voice studio (the voice owner records their own phrases) ────

export function VoiceStudio({
  familyId,
  profiles,
  caps,
  onChanged,
}: {
  familyId: string;
  profiles: VoiceProfile[];
  caps: VoiceCapabilities | null;
  onChanged: () => void;
}) {
  const toast = useToast();
  const mine = profiles.find((p) => p.is_mine && p.status === "ACTIVE") || null;
  const others = profiles.filter((p) => !p.is_mine && p.status === "ACTIVE");
  const [form, setForm] = useState({ display_name: "", relationship_label: "", address_term: "Maa" });
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [synthAgreed, setSynthAgreed] = useState(false);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.display_name.trim().length < 2) {
      toast("Add a name your parent will recognise, like “Anika (daughter)”.", "error");
      return;
    }
    if (!agreed || !caps) return;
    setBusy("create");
    try {
      await api(`/family/${familyId}/voice/profiles`, {
        method: "POST",
        json: { ...form, consent: { agreed: true, statement_version: caps.consent_version } },
      });
      toast("Your voice profile is ready. Record your first phrase below.");
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const revoke = async () => {
    if (!mine) return;
    setBusy("revoke");
    try {
      await api(`/family/${familyId}/voice/profiles/${mine.id}/revoke-consent`, { method: "POST" });
      toast("Consent withdrawn. Every recording of your voice has been deleted.");
      setRevokeOpen(false);
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const synthesis = async (enable: boolean) => {
    if (!mine) return;
    setBusy("synth");
    try {
      if (enable) await api(`/family/${familyId}/voice/profiles/${mine.id}/synthesis`, { method: "POST", json: { consent: true } });
      else await api(`/family/${familyId}/voice/profiles/${mine.id}/synthesis`, { method: "DELETE" });
      toast(enable ? "Custom voice created with your consent." : "Custom voice turned off and deleted.");
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  if (!caps) return null;

  return (
    <div className="space-y-6">
      {!mine ? (
        <Card className="overflow-hidden">
          <div className="bg-gradient-to-br from-terra-soft via-cream to-white px-6 py-6">
            <p className="text-xs font-bold uppercase tracking-wider text-terra-deep">Family Voice</p>
            <h3 className="mt-1 font-display text-2xl font-semibold text-ink">Let your voice remind them</h3>
            <p className="mt-1 max-w-xl text-ink-soft">
              Record a few short, warm phrases. When it&apos;s time for a medicine or a doctor visit, their phone plays your voice first — then reads the
              details in its own clearly-labelled phone voice.
            </p>
          </div>
          <form onSubmit={create} className="grid gap-4 px-6 py-6 sm:grid-cols-3">
            <Field label="Name they'll see">
              {(id) => <input id={id} className={inputClass} placeholder="Anika (daughter)" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />}
            </Field>
            <Field label="Relationship">
              {(id) => <input id={id} className={inputClass} placeholder="Daughter" value={form.relationship_label} onChange={(e) => setForm({ ...form, relationship_label: e.target.value })} />}
            </Field>
            <Field label="What you call them" hint="Used in your phrases, e.g. Maa, Papa, Nani">
              {(id) => <input id={id} className={inputClass} value={form.address_term} onChange={(e) => setForm({ ...form, address_term: e.target.value })} />}
            </Field>
            <div className="sm:col-span-3">
              <div className="rounded-2xl border border-linen bg-cream/70 p-4 text-sm leading-relaxed text-ink-soft">
                <p className="mb-2 flex items-center gap-2 font-semibold text-ink">
                  <ShieldCheck className="h-4 w-4 text-sage" aria-hidden /> Consent (version {caps.consent_version})
                </p>
                {caps.consent_statement}
              </div>
              <label className="mt-3 flex cursor-pointer items-start gap-3">
                <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[#c4553b]" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                <span className="text-sm font-medium text-ink">This is my own voice and I agree to the statement above.</span>
              </label>
            </div>
            <div className="sm:col-span-3">
              <Button type="submit" disabled={!agreed} loading={busy === "create"}>
                <Mic className="h-4 w-4" aria-hidden /> Create my voice profile
              </Button>
            </div>
          </form>
        </Card>
      ) : (
        <Card className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-terra-deep">Your voice</p>
              <h3 className="mt-1 font-display text-2xl font-semibold text-ink">{mine.display_name}</h3>
              <p className="text-sm text-stone">
                Consent given {new Date(mine.consent_given_at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })} · {mine.phrase_categories.length} of {CATEGORIES.length} phrases recorded
                {!mine.is_active && " · switched off by your parent"}
              </p>
            </div>
            <Button variant="ghost" size="sm" className="text-crimson hover:bg-crimson-soft" onClick={() => setRevokeOpen(true)}>
              <Trash2 className="h-4 w-4" aria-hidden /> Withdraw consent &amp; delete
            </Button>
          </div>
          <ul className="mt-6 space-y-3">
            {caps.categories.map((c) => (
              <PhraseRow
                key={c.key}
                familyId={familyId}
                profile={mine}
                category={c.key}
                script={c.script.replace("{addr}", mine.address_term || "Maa")}
                clip={mine.clips.find((x) => x.kind === "PHRASE" && x.phrase_key === c.key) || null}
                maxMb={caps.max_clip_mb}
                onChanged={onChanged}
              />
            ))}
          </ul>
          <div className="mt-6 rounded-2xl border border-linen p-4">
            <p className="flex items-center gap-2 font-semibold text-ink">
              <Sparkles className="h-4 w-4 text-terra" aria-hidden /> Custom voice for medicine names and times (optional)
            </p>
            {mine.synthesis_enabled ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-stone">On. DOR speaks whole reminders in your consented custom voice. Only DOR&apos;s reminder templates can use it.</p>
                <Button variant="secondary" size="sm" loading={busy === "synth"} onClick={() => synthesis(false)}>
                  Turn off &amp; delete custom voice
                </Button>
              </div>
            ) : caps.synthesis_available ? (
              <div className="mt-2 space-y-3">
                <p className="text-sm text-stone">{caps.synthesis_consent_statement}</p>
                <label className="flex items-start gap-3 text-sm font-medium text-ink">
                  <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[#c4553b]" checked={synthAgreed} onChange={(e) => setSynthAgreed(e.target.checked)} />I agree to create a custom voice from my recordings.
                </label>
                <Button size="sm" disabled={!synthAgreed || !mine.clips.length} loading={busy === "synth"} onClick={() => synthesis(true)}>
                  Create custom voice
                </Button>
              </div>
            ) : (
              <p className="mt-2 text-sm text-stone">
                Not available on this DOR server ({caps.synthesis_unavailable_reason?.toLowerCase()}). Your recorded phrase plays first; medicine names and times are read by
                the phone&apos;s own voice — DOR never pretends that voice is yours.
              </p>
            )}
          </div>
        </Card>
      )}

      {others.length > 0 && (
        <Card className="p-6">
          <h3 className="font-display text-lg font-semibold text-ink">Other family voices</h3>
          <p className="text-sm text-stone">Each person records only their own voice. Recordings can be heard by their owner and the parents.</p>
          <ul className="mt-4 divide-y divide-linen">
            {others.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span>
                  <span className="block font-semibold text-ink">{p.display_name}</span>
                  <span className="text-sm text-stone">{p.phrase_categories.length ? p.phrase_categories.map((k) => CATEGORY_COPY[k]?.label).join(" · ") : "No phrases recorded yet"}</span>
                </span>
                {!p.is_active && <Badge tone="neutral">Switched off</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Sheet
        open={revokeOpen}
        onClose={() => setRevokeOpen(false)}
        title="Withdraw consent?"
        tone="critical"
        description="Every recording of your voice, any custom voice and anything generated from it will be permanently deleted. Reminders will switch to the standard alarm."
        footer={
          <>
            <Button variant="ghost" onClick={() => setRevokeOpen(false)}>
              Keep my voice
            </Button>
            <Button variant="danger" loading={busy === "revoke"} onClick={revoke}>
              Withdraw &amp; delete everything
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-soft">You can add your voice again later with fresh consent.</p>
      </Sheet>
    </div>
  );
}

function PhraseRow({
  familyId,
  profile,
  category,
  script,
  clip,
  maxMb,
  onChanged,
}: {
  familyId: string;
  profile: VoiceProfile;
  category: ReminderCategory;
  script: string;
  clip: VoiceClip | null;
  maxMb: number;
  onChanged: () => void;
}) {
  const toast = useToast();
  const rec = useRecorder();
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const copy = CATEGORY_COPY[category];

  const save = async () => {
    if (!rec.blob) return;
    if (rec.blob.size > maxMb * 1024 * 1024) {
      toast(`That recording is too long. Keep it under ${maxMb} MB (a few seconds).`, "error");
      return;
    }
    setSaving(true);
    try {
      const fd = new FormData();
      const ext = rec.blob.type.includes("mp4") ? "m4a" : rec.blob.type.includes("ogg") ? "ogg" : "webm";
      fd.append("audio", rec.blob, `${category.toLowerCase()}.${ext}`);
      fd.append("kind", "PHRASE");
      fd.append("phrase_key", category);
      fd.append("transcript", script);
      await api(`/family/${familyId}/voice/profiles/${profile.id}/clips`, { method: "POST", body: fd, timeoutMs: 45000 });
      toast(`${copy.label}: your phrase is saved.`);
      rec.reset();
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!clip) return;
    setDeleting(true);
    try {
      await api(`/family/${familyId}/voice/profiles/${profile.id}/clips/${clip.id}`, { method: "DELETE" });
      toast("Recording deleted");
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <li className={cx("rounded-3xl border p-4 transition", rec.state === "recording" ? "border-crimson/40 bg-crimson-soft/30" : "border-linen bg-white")}>
      <div className="flex flex-wrap items-start gap-4">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-sand text-xl" aria-hidden>
          {copy.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
            {copy.label}
            {clip ? (
              <Badge tone="good">
                <Check className="h-3 w-3" aria-hidden /> Recorded
              </Badge>
            ) : (
              <Badge tone="attention">Not recorded</Badge>
            )}
          </p>
          <p className="mt-1 text-sm text-stone">Say: “{script}”</p>
          {rec.error && <p className="mt-2 text-sm font-medium text-crimson">{rec.error}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {rec.state === "recording" ? (
            <Button variant="danger" size="sm" onClick={rec.stop}>
              <Square className="h-3.5 w-3.5" aria-hidden /> Stop · {rec.seconds}s
            </Button>
          ) : rec.state === "recorded" && rec.url ? (
            <>
              <ClipPlay url={rec.url} label="Listen" />
              <Button variant="ghost" size="sm" onClick={rec.reset} aria-label="Discard and record again">
                <RotateCcw className="h-4 w-4" aria-hidden />
              </Button>
              <Button size="sm" loading={saving} onClick={save}>
                Save phrase
              </Button>
            </>
          ) : (
            <>
              {clip?.audio_url && <ClipPlay url={clip.audio_url} label="Play" />}
              <Button variant={clip ? "secondary" : "primary"} size="sm" onClick={rec.start} loading={rec.state === "requesting"}>
                <Mic className="h-4 w-4" aria-hidden /> {clip ? "Re-record" : "Record"}
              </Button>
              {clip && (
                <Button variant="ghost" size="sm" loading={deleting} onClick={remove} aria-label={`Delete ${copy.label} recording`}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </li>
  );
}
