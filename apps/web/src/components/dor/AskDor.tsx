"use client";

import React, { useEffect, useRef, useState } from "react";
import { FileText, Mic, MicOff, Send, ShieldAlert, Sparkles, Volume2, VolumeX } from "lucide-react";
import { api, apiFetch, errorMessage } from "@/lib/api";
import type { ChatReply, PendingAction } from "@/lib/types";
import { Button, CallLink, cx, useToast } from "./ui";

interface Turn {
  id: string;
  who: "user" | "dor";
  text: string;
  pending?: PendingAction[];
  sources?: ChatReply["sources"];
  provider?: string | null;
  actions?: string[];
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

function getRecognition(): SpeechRecognitionLike | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

function speak(text: string, lang: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/[“”"]/g, ""));
  u.lang = lang;
  u.rate = 0.95;
  window.speechSynthesis.speak(u);
}

const PROVIDER_LABEL: Record<string, string> = { local: "DOR built-in assistant", gemini: "Google Gemini", openai: "OpenAI" };

export function AskDor({
  familyId,
  variant,
  suggestions,
  greeting,
  onAction,
}: {
  familyId: string;
  variant: "parent" | "child";
  suggestions: string[];
  greeting: string;
  onAction?: () => void;
}) {
  const toast = useToast();
  const large = variant === "parent";
  const [turns, setTurns] = useState<Turn[]>([{ id: "hello", who: "dor", text: greeting }]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceOn, setVoiceOn] = useState(large);
  const [lang, setLang] = useState<"hi-IN" | "en-IN">(large ? "hi-IN" : "en-IN");
  const [supported, setSupported] = useState(false);
  const [resolving, setResolving] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const recog = useRef<SpeechRecognitionLike | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setSupported(Boolean(getRecognition())), 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [turns, sending]);

  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || sending) return;
    setInput("");
    setTurns((t) => [...t, { id: `u-${Date.now()}`, who: "user", text }]);
    setSending(true);
    try {
      const reply = await api<ChatReply>(`/family/${familyId}/ai/chat`, {
        method: "POST",
        json: { message: text, session_id: sessionId, language: lang },
        timeoutMs: 45000,
      });
      setSessionId(reply.session_id || undefined);
      setTurns((t) => [
        ...t,
        { id: `d-${Date.now()}`, who: "dor", text: reply.response, pending: reply.pending_actions, sources: reply.sources, provider: reply.provider, actions: reply.actions_taken },
      ]);
      if (voiceOn) speak(reply.response, lang);
      if (reply.actions_taken.length) onAction?.();
    } catch (err) {
      setTurns((t) => [...t, { id: `e-${Date.now()}`, who: "dor", text: `I couldn't answer just now: ${errorMessage(err)}` }]);
    } finally {
      setSending(false);
    }
  };

  const resolve = async (turnId: string, action: PendingAction, confirm: boolean) => {
    setResolving(action.id);
    try {
      const res = await api<{ status: string; message: string; actions_taken: string[] }>(
        `/family/${familyId}/ai/actions/${action.id}/${confirm ? "confirm" : "cancel"}`,
        { method: "POST" },
      );
      setTurns((t) =>
        t.map((turn) =>
          turn.id === turnId ? { ...turn, pending: turn.pending?.map((p) => (p.id === action.id ? { ...p, status: res.status } : p)) } : turn,
        ),
      );
      const msg = res.status === "CONFIRMED" ? res.message : res.status === "CANCELLED" ? "Okay, I won't do that." : res.message;
      setTurns((t) => [...t, { id: `r-${Date.now()}`, who: "dor", text: msg }]);
      if (voiceOn) speak(msg, lang);
      if (res.status === "CONFIRMED") onAction?.();
    } catch (err) {
      toast(errorMessage(err), "error");
      setTurns((t) =>
        t.map((turn) =>
          turn.id === turnId ? { ...turn, pending: turn.pending?.map((p) => (p.id === action.id ? { ...p, status: "EXPIRED" } : p)) } : turn,
        ),
      );
    } finally {
      setResolving(null);
    }
  };

  const listen = () => {
    if (listening) {
      recog.current?.stop();
      return;
    }
    const r = getRecognition();
    if (!r) {
      toast("Voice input isn't supported in this browser. Please type instead.", "info");
      return;
    }
    r.lang = lang;
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript || "";
      if (transcript) void send(transcript);
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed") toast("Microphone permission was denied. You can type instead.", "error");
      else if (e.error !== "no-speech" && e.error !== "aborted") toast("I couldn't hear that clearly. Please try again.", "error");
    };
    r.onend = () => setListening(false);
    recog.current = r;
    window.speechSynthesis?.cancel();
    setListening(true);
    r.start();
  };

  const openSource = async (documentId: string) => {
    try {
      const res = await apiFetch(`/family/${familyId}/documents/${documentId}/file`);
      if (!res.ok) throw new Error(res.status === 403 ? "That document isn't shared with you" : "Couldn't open the document");
      window.open(URL.createObjectURL(await res.blob()), "_blank", "noopener");
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-linen px-5 py-3">
        <div className="flex items-center gap-2 text-sm text-stone">
          <Sparkles className="h-4 w-4 text-terra" aria-hidden />
          Answers only from your family&apos;s shared records
        </div>
        <div className="flex items-center gap-1">
          <div className="flex rounded-xl bg-sand p-0.5 text-xs font-semibold" role="group" aria-label="Voice language">
            {(["hi-IN", "en-IN"] as const).map((l) => (
              <button key={l} onClick={() => setLang(l)} aria-pressed={lang === l} className={cx("rounded-lg px-2.5 py-1", lang === l ? "bg-white text-ink shadow-sm" : "text-stone")}>
                {l === "hi-IN" ? "हिंदी" : "English"}
              </button>
            ))}
          </div>
          <button
            onClick={() => {
              setVoiceOn((v) => !v);
              window.speechSynthesis?.cancel();
            }}
            className="grid h-9 w-9 place-items-center rounded-xl text-stone hover:bg-sand"
            aria-label={voiceOn ? "Turn off spoken replies" : "Turn on spoken replies"}
            aria-pressed={voiceOn}
          >
            {voiceOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <div className="scrollbar-thin flex-1 space-y-4 overflow-y-auto px-5 py-5" aria-live="polite">
        {turns.map((turn) => (
          <div key={turn.id} className={cx("flex", turn.who === "user" ? "justify-end" : "justify-start")}>
            <div className={cx("max-w-[85%] space-y-2", turn.who === "user" && "items-end")}>
              <div
                className={cx(
                  "rounded-3xl px-4 py-3 leading-relaxed",
                  large ? "text-lg" : "text-[0.95rem]",
                  turn.who === "user" ? "rounded-br-lg bg-ink text-white" : "rounded-bl-lg bg-sand text-ink",
                )}
              >
                {turn.text}
              </div>
              {turn.sources && turn.sources.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {turn.sources.map((s) => (
                    <button key={s.document_id} onClick={() => openSource(s.document_id)} className="inline-flex items-center gap-1.5 rounded-full border border-linen bg-white px-3 py-1 text-xs font-semibold text-ink-soft hover:border-terra hover:text-terra-deep">
                      <FileText className="h-3.5 w-3.5" aria-hidden /> {s.title}
                    </button>
                  ))}
                </div>
              )}
              {turn.pending?.map((p) => {
                const isSos = p.tool === "trigger_emergency_sos";
                const settled = p.status !== "PENDING";
                return (
                  <div key={p.id} className={cx("rounded-3xl border p-4", isSos ? "border-crimson/30 bg-crimson-soft/60" : "border-terra/25 bg-terra-soft/40")}>
                    <p className="text-xs font-bold uppercase tracking-wide text-stone">{settled ? "Request" : "Needs your OK"}</p>
                    <p className={cx("mt-1 font-semibold text-ink", large && "text-lg")}>{p.summary}</p>
                    {settled ? (
                      <p className="mt-2 text-sm font-semibold text-ink-soft">
                        {p.status === "CONFIRMED" ? "✓ Done" : p.status === "CANCELLED" ? "Cancelled" : p.status === "FAILED" ? "Couldn't complete" : "Expired — ask again"}
                      </p>
                    ) : (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button variant={isSos ? "danger" : "primary"} size={large ? "lg" : "md"} loading={resolving === p.id} onClick={() => resolve(turn.id, p, true)}>
                          {isSos && <ShieldAlert className="h-5 w-5" aria-hidden />}
                          {isSos ? "Send SOS" : "Confirm"}
                        </Button>
                        <Button variant="secondary" size={large ? "lg" : "md"} disabled={resolving === p.id} onClick={() => resolve(turn.id, p, false)}>
                          Cancel
                        </Button>
                        {isSos && (
                          <CallLink phone="112" showNumber={false} className="inline-flex items-center rounded-2xl px-3 text-sm font-semibold text-crimson underline">
                            Call 112
                          </CallLink>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              {turn.who === "dor" && turn.provider && <p className="px-1 text-[0.7rem] text-stone">via {PROVIDER_LABEL[turn.provider] || turn.provider}</p>}
            </div>
          </div>
        ))}
        {sending && (
          <div className="flex justify-start">
            <div className="flex gap-1 rounded-3xl rounded-bl-lg bg-sand px-4 py-4" aria-label="DOR is thinking">
              {[0, 1, 2].map((i) => (
                <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-stone" style={{ animationDelay: `${i * 120}ms` }} />
              ))}
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="border-t border-linen px-4 pb-4 pt-3">
        <div className="mb-3 flex gap-2 overflow-x-auto pb-1 scrollbar-thin">
          {suggestions.map((s) => (
            <button key={s} onClick={() => send(s)} disabled={sending} className={cx("shrink-0 rounded-full border border-linen bg-white px-3.5 py-1.5 font-medium text-ink-soft hover:border-terra hover:text-terra-deep", large ? "text-base" : "text-sm")}>
              {s}
            </button>
          ))}
        </div>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          {supported && (
            <button
              type="button"
              onClick={listen}
              className={cx(
                "grid shrink-0 place-items-center rounded-2xl text-white transition",
                large ? "h-14 w-14" : "h-11 w-11",
                listening ? "animate-pulse bg-crimson" : "bg-terra hover:bg-terra-deep",
              )}
              aria-label={listening ? "Stop listening" : "Speak to DOR"}
              aria-pressed={listening}
            >
              {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>
          )}
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={listening ? "Listening…" : large ? "Type or tap the mic and speak" : "Ask about medicines, visits, documents…"}
            aria-label="Message DOR"
            maxLength={2000}
            className={cx("min-w-0 flex-1 rounded-2xl border border-linen bg-white px-4 text-ink placeholder:text-stone/70 focus:border-terra focus:outline-none focus:ring-4 focus:ring-terra/10", large ? "h-14 text-lg" : "h-11")}
          />
          <Button type="submit" size={large ? "lg" : "md"} variant="secondary" disabled={!input.trim()} loading={sending} aria-label="Send">
            <Send className="h-4 w-4" aria-hidden />
          </Button>
        </form>
      </div>
    </div>
  );
}
