"use client";

import React, { useEffect, useRef, useState } from "react";
import { Heart, Mic, RotateCcw, Send, Square } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { ago, firstName } from "@/lib/format";
import { clientId } from "@/lib/hooks";
import type { Message } from "@/lib/types";
import { VoiceNote } from "./care";
import { Button, cx, EmptyState, ErrorState, Skeleton, useToast } from "./ui";
import { useRecorder } from "./voice";

interface Pending {
  clientId: string;
  content: string;
  kind: "TEXT" | "PRESENCE";
  failed: boolean;
}

const PRESENCE = ["Thinking of you ❤️", "Hope you're resting well", "Proud of you", "Call you this evening?"];
const PARENT_PRESENCE = ["I'm doing well 🙂", "Thinking of you all ❤️", "Call me when free", "Ate my food, don't worry"];

/**
 * Family thread. Text and presence use a client idempotency key, so a retry after a dropped
 * connection can never create a duplicate message on the server.
 */
export function FamilyMessages({
  familyId,
  meId,
  messages,
  loading,
  error,
  onReload,
  large,
}: {
  familyId: string;
  meId: string;
  messages: Message[] | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  large?: boolean;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<Pending[]>([]);
  const rec = useRecorder();
  const [sendingVoice, setSendingVoice] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages?.length, pending.length]);

  const deliver = async (p: Pending) => {
    setPending((list) => list.map((x) => (x.clientId === p.clientId ? { ...x, failed: false } : x)));
    try {
      await api(`/family/${familyId}/${p.kind === "PRESENCE" ? "presence" : "messages"}`, {
        method: "POST",
        json: { content: p.content, client_id: p.clientId },
      });
      setPending((list) => list.filter((x) => x.clientId !== p.clientId));
      onReload();
      if (p.kind === "PRESENCE") toast("Sent. They'll see it right away.");
    } catch (err) {
      setPending((list) => list.map((x) => (x.clientId === p.clientId ? { ...x, failed: true } : x)));
      toast(errorMessage(err), "error");
    }
  };

  const send = (content: string, kind: "TEXT" | "PRESENCE") => {
    const text = content.trim();
    if (!text) return;
    const p: Pending = { clientId: clientId(), content: text, kind, failed: false };
    setPending((list) => [...list, p]);
    if (kind === "TEXT") setDraft("");
    void deliver(p);
  };

  const sendVoice = async () => {
    if (!rec.blob) return;
    setSendingVoice(true);
    try {
      const fd = new FormData();
      fd.append("audio", rec.blob, rec.blob.type.includes("mp4") ? "note.m4a" : "note.webm");
      await api(`/family/${familyId}/messages/voice`, { method: "POST", body: fd, timeoutMs: 45000 });
      rec.reset();
      toast("Voice note sent");
      onReload();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setSendingVoice(false);
    }
  };

  const quick = large ? PARENT_PRESENCE : PRESENCE;

  return (
    <div className="flex min-h-0 flex-col">
      <div className={cx("scrollbar-thin space-y-3 overflow-y-auto pr-1", large ? "max-h-[28rem]" : "max-h-[32rem]")} aria-live="polite">
        {loading && !messages ? (
          <div className="space-y-3">
            <Skeleton className="h-14 w-2/3" />
            <Skeleton className="ml-auto h-14 w-1/2" />
          </div>
        ) : error && !messages ? (
          <ErrorState message={error} onRetry={onReload} />
        ) : !messages?.length && !pending.length ? (
          <EmptyState icon={<Heart className="h-5 w-5" />} title="No messages yet" body="Say hello — a few warm words go a long way." />
        ) : (
          <>
            {messages?.map((m) => {
              const mine = m.sender_id === meId;
              const presence = m.message_type === "PRESENCE";
              return (
                <div key={m.id} className={cx("flex", mine ? "justify-end" : "justify-start")}>
                  <div className={cx("max-w-[80%]", mine && "text-right")}>
                    {!mine && <p className="mb-0.5 px-1 text-xs font-semibold text-stone">{firstName(m.sender_name)}</p>}
                    <div
                      className={cx(
                        "inline-block rounded-3xl px-4 py-2.5 text-left",
                        large ? "text-lg" : "text-[0.95rem]",
                        presence ? "border border-terra/30 bg-terra-soft text-terra-deep" : mine ? "rounded-br-lg bg-ink text-white" : "rounded-bl-lg bg-sand text-ink",
                      )}
                    >
                      {presence && <Heart className="mr-1.5 inline h-4 w-4" aria-hidden />}
                      {m.message_type === "AUDIO" && m.audio_url ? <VoiceNote url={m.audio_url} /> : null}
                      {m.content && <span className={cx(m.message_type === "AUDIO" && "ml-2")}>{m.content}</span>}
                    </div>
                    <p className="mt-0.5 px-1 text-[0.7rem] text-stone">{ago(m.created_at)}</p>
                  </div>
                </div>
              );
            })}
            {pending.map((p) => (
              <div key={p.clientId} className="flex justify-end">
                <div className="max-w-[80%] text-right">
                  <div className={cx("inline-block rounded-3xl rounded-br-lg px-4 py-2.5 text-left text-white", p.failed ? "bg-crimson/80" : "bg-ink/60")}>{p.content}</div>
                  <p className="mt-0.5 px-1 text-[0.7rem] text-stone">
                    {p.failed ? (
                      <button className="inline-flex items-center gap-1 font-semibold text-crimson" onClick={() => deliver(p)}>
                        <RotateCcw className="h-3 w-3" aria-hidden /> Not sent — retry
                      </button>
                    ) : (
                      "Sending…"
                    )}
                  </p>
                </div>
              </div>
            ))}
          </>
        )}
        <div ref={endRef} />
      </div>

      <div className="mt-4 flex gap-2 overflow-x-auto pb-1 scrollbar-thin">
        {quick.map((q) => (
          <button
            key={q}
            onClick={() => send(q, "PRESENCE")}
            className={cx("shrink-0 rounded-full border border-terra/25 bg-terra-soft/50 px-3.5 py-1.5 font-semibold text-terra-deep hover:bg-terra-soft", large ? "text-base" : "text-sm")}
          >
            {q}
          </button>
        ))}
      </div>

      {rec.state === "recorded" && rec.url ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl bg-cream p-3">
          <audio src={rec.url} controls className="h-10 max-w-full" />
          <Button variant="ghost" size="sm" onClick={rec.reset}>
            Discard
          </Button>
          <Button size="sm" onClick={sendVoice} loading={sendingVoice}>
            Send voice note
          </Button>
        </div>
      ) : (
        <form
          className="mt-3 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(draft, "TEXT");
          }}
        >
          <button
            type="button"
            onClick={rec.state === "recording" ? rec.stop : rec.start}
            className={cx(
              "grid shrink-0 place-items-center rounded-2xl text-white",
              large ? "h-14 w-14" : "h-11 w-11",
              rec.state === "recording" ? "animate-pulse bg-crimson" : "bg-terra hover:bg-terra-deep",
            )}
            aria-label={rec.state === "recording" ? `Stop recording (${rec.seconds}s)` : "Record a voice note"}
          >
            {rec.state === "recording" ? <Square className="h-4 w-4" /> : <Mic className="h-5 w-5" />}
          </button>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={2000}
            placeholder={rec.state === "recording" ? `Recording… ${rec.seconds}s` : "Write a message"}
            aria-label="Message"
            className={cx(
              "min-w-0 flex-1 rounded-2xl border border-linen bg-white px-4 text-ink placeholder:text-stone/70 focus:border-terra focus:outline-none focus:ring-4 focus:ring-terra/10",
              large ? "h-14 text-lg" : "h-11",
            )}
          />
          <Button type="submit" size={large ? "lg" : "md"} disabled={!draft.trim()} aria-label="Send message">
            <Send className="h-4 w-4" aria-hidden />
          </Button>
        </form>
      )}
      {rec.error && <p className="mt-2 text-sm text-crimson">{rec.error}</p>}
    </div>
  );
}
