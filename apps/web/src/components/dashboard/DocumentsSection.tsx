"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, FileText, GitCompareArrows, MessageCircleQuestion, Search, Trash2, Upload } from "lucide-react";
import { Badge, Button, Card, cx, EmptyState, ErrorState, Field, inputClass, LoadingCard, PrivateState, SectionHeader, Sheet, useToast } from "@/components/dor/ui";
import { api, apiFetch, errorMessage } from "@/lib/api";
import { dayLabel } from "@/lib/format";
import type { DocumentHit, DocumentItem, MedicationDiff, VaultAnswer } from "@/lib/types";
import { useFamily, useFamilyResource } from "./context";

const DOC_TYPES: Record<string, string> = {
  PRESCRIPTION: "Prescription",
  LAB_REPORT: "Lab report",
  DISCHARGE_SUMMARY: "Discharge summary",
  INSURANCE: "Insurance",
  BILL: "Bill",
  OTHER: "Other",
};

const OCR: Record<string, { label: string; tone: "good" | "attention" | "neutral" | "critical" }> = {
  DONE: { label: "Readable", tone: "good" },
  PENDING: { label: "Reading…", tone: "attention" },
  UNAVAILABLE: { label: "Stored (no text)", tone: "neutral" },
  FAILED: { label: "Couldn't read", tone: "critical" },
};

export function DocumentsSection() {
  const { familyId, refresh } = useFamily();
  const toast = useToast();
  const docs = useFamilyResource<DocumentItem[]>("/documents");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<DocumentHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<DocumentItem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [diffFor, setDiffFor] = useState<DocumentItem | null>(null);

  if (docs.privacy) {
    return (
      <Card className="p-6">
        <SectionHeader title="Document vault" />
        <PrivateState message={docs.privacy} />
      </Card>
    );
  }

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    if (q.trim().length < 2) {
      setHits(null);
      return;
    }
    setSearching(true);
    try {
      setHits(await api<DocumentHit[]>(`/family/${familyId}/documents/search?query=${encodeURIComponent(q.trim())}&limit=8`));
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setSearching(false);
    }
  };

  const open = async (d: DocumentItem) => {
    setBusy(`open:${d.id}`);
    try {
      const res = await apiFetch(d.file_url);
      if (!res.ok) throw new Error(res.status === 403 ? "This document isn't shared with you" : "Couldn't open the document");
      window.open(URL.createObjectURL(await res.blob()), "_blank", "noopener");
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!confirmDelete) return;
    setBusy("delete");
    try {
      await api(`/family/${familyId}/documents/${confirmDelete.id}`, { method: "DELETE" });
      toast("Document deleted");
      setConfirmDelete(null);
      refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  const list = hits ? hits.map((h) => h.document) : docs.data || [];
  const snippets = Object.fromEntries((hits || []).map((h) => [h.document.id, h.snippet]));

  return (
    <Card className="p-6">
      <SectionHeader
        title="Document vault"
        subtitle="Prescriptions, reports and insurance — searchable, and readable by Ask DOR."
        action={
          <Button size="sm" onClick={() => setUploadOpen(true)}>
            <Upload className="h-4 w-4" aria-hidden /> Upload
          </Button>
        }
      />
      <AskVault />
      <form onSubmit={search} className="mb-5 flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-stone" aria-hidden />
          <input className={cx(inputClass, "pl-10")} value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setHits(null); }} placeholder="Search inside documents — e.g. “HbA1c” or “Dr. Gupta”" aria-label="Search documents" />
        </div>
        <Button type="submit" variant="secondary" loading={searching}>
          Search
        </Button>
      </form>
      {docs.loading && !docs.data ? (
        <LoadingCard lines={3} />
      ) : docs.error && !docs.data ? (
        <ErrorState message={docs.error} onRetry={docs.reload} />
      ) : !list.length ? (
        <EmptyState icon={<FileText className="h-5 w-5" />} title={hits ? "No matches" : "No documents yet"} body={hits ? "Try a different word." : "Upload a prescription photo or PDF."} />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {list.map((d) => {
            const meds = d.extracted_entities?.medications || [];
            return (
              <li key={d.id} className="rounded-3xl border border-linen p-4">
                <div className="flex items-start gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-sky-soft text-sky">
                    <FileText className="h-5 w-5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-ink">{d.title}</p>
                    <p className="text-sm text-stone">
                      {DOC_TYPES[d.doc_type] || d.doc_type} · {dayLabel(d.uploaded_at)} · {(d.size_bytes / 1024).toFixed(0)} KB
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <Badge tone={OCR[d.ocr_status]?.tone}>{OCR[d.ocr_status]?.label || d.ocr_status}</Badge>
                      {d.extracted_entities?.doctor && <Badge tone="info">{d.extracted_entities.doctor}</Badge>}
                    </div>
                    {snippets[d.id] && <p className="mt-2 line-clamp-2 rounded-xl bg-cream px-3 py-2 text-sm text-ink-soft">…{snippets[d.id]}…</p>}
                    {meds.length > 0 && <p className="mt-2 text-sm text-ink-soft">Medicines found: {meds.map((m) => m.name).join(", ")}</p>}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" loading={busy === `open:${d.id}`} onClick={() => open(d)}>
                    Open
                  </Button>
                  {d.doc_type === "PRESCRIPTION" && meds.length > 0 && (
                    <Button size="sm" variant="soft" onClick={() => setDiffFor(d)}>
                      <GitCompareArrows className="h-4 w-4" aria-hidden /> Compare with current medicines
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(d)} aria-label={`Delete ${d.title}`}>
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {uploadOpen && (
        <UploadSheet
          onClose={() => setUploadOpen(false)}
          onSaved={(doc) => {
            setUploadOpen(false);
            refresh();
            // A new prescription is the moment to review what changes: open the diff once it's been read.
            if (doc.doc_type === "PRESCRIPTION") void waitAndCompare(familyId, doc, setDiffFor, toast);
          }}
        />
      )}
      {diffFor && <DiffSheet doc={diffFor} onClose={() => setDiffFor(null)} onApplied={() => { setDiffFor(null); refresh(); }} />}
      <Sheet
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Delete this document?"
        description={confirmDelete?.title}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
              Keep it
            </Button>
            <Button variant="danger" loading={busy === "delete"} onClick={remove}>
              Delete permanently
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-soft">The file and its searchable text are removed for everyone in the family.</p>
      </Sheet>
    </Card>
  );
}

async function waitAndCompare(familyId: string, doc: DocumentItem, open: (d: DocumentItem) => void, toast: (m: string, k?: "success" | "error" | "info") => void) {
  for (let i = 0; i < 15; i++) {
    try {
      const fresh = await api<DocumentItem>(`/family/${familyId}/documents/${doc.id}`);
      if (fresh.ocr_status === "DONE") {
        if (fresh.extracted_entities?.medications?.length) open(fresh);
        else toast("Read the prescription, but no medicines were recognised. You can add them under Medicines.", "info");
        return;
      }
      if (fresh.ocr_status !== "PENDING") return;
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

// ─── Ask the vault ───────────────────────────────────────────────

function AskVault() {
  const { familyId } = useFamily();
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState<VaultAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      setAnswer(await api<VaultAnswer>(`/family/${familyId}/documents/ask`, { method: "POST", json: { question: q.trim() } }));
    } catch (err) {
      setError(errorMessage(err));
      setAnswer(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mb-5 rounded-3xl bg-cream p-4">
      <form onSubmit={ask} className="flex gap-2">
        <div className="relative flex-1">
          <MessageCircleQuestion className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-stone" aria-hidden />
          <input className={cx(inputClass, "pl-10")} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask the vault — “What dose of Metformin was prescribed?”" aria-label="Ask a question about the documents" />
        </div>
        <Button type="submit" loading={busy}>
          Ask
        </Button>
      </form>
      {error && <p className="mt-3 text-sm font-semibold text-crimson">{error}</p>}
      {answer && (
        <div className="mt-3 rounded-2xl bg-white px-4 py-3" aria-live="polite">
          <p className={cx("text-ink", !answer.found && "text-ink-soft")}>{answer.answer}</p>
          {answer.found && answer.sources.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {answer.sources.map((src) => (
                <Badge key={src.document_id} tone="info">
                  <FileText className="h-3 w-3" aria-hidden /> {src.title}
                </Badge>
              ))}
            </div>
          )}
          <p className="mt-2 text-xs text-stone">Answers come only from what DOR read in these documents. Check with the doctor before changing any medicine.</p>
        </div>
      )}
    </div>
  );
}

// ─── Prescription diff ───────────────────────────────────────────

function DiffSheet({ doc, onClose, onApplied }: { doc: DocumentItem; onClose: () => void; onApplied: () => void }) {
  const { familyId } = useFamily();
  const toast = useToast();
  const [diff, setDiff] = useState<MedicationDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [start, setStart] = useState<Set<string>>(new Set());
  const [update, setUpdate] = useState<Set<string>>(new Set());
  const [stop, setStop] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api<MedicationDiff>(`/family/${familyId}/documents/${doc.id}/medication-diff`)
      .then((d) => {
        if (!live) return;
        setDiff(d);
        setStart(new Set(d.start.map((s) => s.name)));
        setUpdate(new Set(d.continue.filter((c) => c.changed).map((c) => c.medication_id)));
      })
      .catch((err) => live && setError(errorMessage(err)));
    return () => {
      live = false;
    };
  }, [familyId, doc.id]);

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setter(next);
  };
  const apply = async () => {
    setBusy(true);
    try {
      const res = await api<{ started: string[]; updated: string[]; stopped: string[] }>(`/family/${familyId}/documents/${doc.id}/apply-medication-diff`, {
        method: "POST",
        json: { start: [...start], update: [...update], stop: [...stop] },
      });
      const n = res.started.length + res.updated.length + res.stopped.length;
      toast(n ? `Medicines updated: ${n} change${n === 1 ? "" : "s"}` : "No changes made");
      onApplied();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const unchanged = diff?.continue.filter((c) => !c.changed) || [];
  const changed = diff?.continue.filter((c) => c.changed) || [];
  return (
    <Sheet
      open
      onClose={onClose}
      title="What this prescription changes"
      description={diff ? `${diff.document_title}${diff.doctor ? ` · ${diff.doctor}` : ""}${diff.date ? ` · ${diff.date}` : ""}` : doc.title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Not now
          </Button>
          <Button onClick={apply} loading={busy} disabled={!diff || (!start.size && !update.size && !stop.size)}>
            Apply ticked changes
          </Button>
        </>
      }
    >
      {error ? (
        <ErrorState message={error} compact />
      ) : !diff ? (
        <LoadingCard lines={3} />
      ) : (
        <div className="space-y-5">
          {diff.start.length > 0 && (
            <section>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-sage">Start</h3>
              <div className="space-y-2">
                {diff.start.map((s) => (
                  <DiffRow key={s.name} tone="good" checked={start.has(s.name)} onChange={() => toggle(start, setStart, s.name)} title={s.name} detail={[s.dosage, s.frequency, s.schedule, s.duration && `for ${s.duration}`].filter(Boolean).join(" · ")} />
                ))}
              </div>
            </section>
          )}
          {changed.length > 0 && (
            <section>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-sky">Continue, with a change</h3>
              <div className="space-y-2">
                {changed.map((c) => (
                  <DiffRow
                    key={c.medication_id}
                    tone="info"
                    checked={update.has(c.medication_id)}
                    onChange={() => toggle(update, setUpdate, c.medication_id)}
                    title={c.name}
                    detail={
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        {c.current_strength || c.current_dosage} · {c.current_schedule}
                        <ArrowRight className="h-3.5 w-3.5" aria-label="becomes" />
                        <span className="font-semibold text-ink">
                          {c.prescribed_strength || c.prescribed_dosage} · {c.prescribed_schedule}
                        </span>
                      </span>
                    }
                  />
                ))}
              </div>
            </section>
          )}
          {unchanged.length > 0 && (
            <section>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-stone">Continue as before</h3>
              <div className="space-y-2">
                {unchanged.map((c) => (
                  <DiffRow key={c.medication_id} tone="neutral" title={c.name} detail={`${c.current_dosage} · ${c.current_schedule}`} />
                ))}
              </div>
            </section>
          )}
          {diff.stop.length > 0 && (
            <section>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-amber">Stop?</h3>
              <p className="mb-2 rounded-2xl bg-amber-soft px-4 py-2.5 text-sm text-ink">{diff.note}</p>
              <div className="space-y-2">
                {diff.stop.map((s) => (
                  <DiffRow key={s.medication_id} tone="attention" checked={stop.has(s.medication_id)} onChange={() => toggle(stop, setStop, s.medication_id)} title={s.name} detail={`${s.dosage} · ${s.schedule} — tick only if the doctor said to stop`} />
                ))}
              </div>
            </section>
          )}
          {!diff.start.length && !changed.length && !diff.stop.length && <p className="text-ink-soft">This prescription matches the medicines already being tracked.</p>}
        </div>
      )}
    </Sheet>
  );
}

function DiffRow({ checked, onChange, title, detail, tone }: { checked?: boolean; onChange?: () => void; title: React.ReactNode; detail?: React.ReactNode; tone: "good" | "info" | "attention" | "neutral" }) {
  return (
    <label className={cx("flex items-start gap-3 rounded-2xl border px-4 py-3", onChange ? "cursor-pointer border-linen hover:bg-cream" : "border-transparent bg-sand/60")}>
      {onChange ? <input type="checkbox" className="mt-1 h-5 w-5 accent-[#c4553b]" checked={checked} onChange={onChange} /> : <span className="mt-1 h-5 w-5" aria-hidden />}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 font-semibold text-ink">
          {title}
          <Badge tone={tone}>{tone === "good" ? "Start" : tone === "info" ? "Changed" : tone === "attention" ? "Not on this prescription" : "Continue"}</Badge>
        </span>
        {detail && <span className="text-sm text-stone">{detail}</span>}
      </span>
    </label>
  );
}

function UploadSheet({ onClose, onSaved }: { onClose: () => void; onSaved: (doc: DocumentItem) => void }) {
  const { familyId } = useFamily();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [type, setType] = useState("PRESCRIPTION");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!file) return setError("Choose a PDF, JPEG or PNG file.");
    if (file.size > 10 * 1024 * 1024) return setError("Files can be up to 10 MB.");
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("doc_type", type);
      if (title.trim()) fd.append("title", title.trim());
      const doc = await api<DocumentItem>(`/family/${familyId}/documents`, { method: "POST", body: fd, timeoutMs: 60000 });
      toast(type === "PRESCRIPTION" ? "Uploaded — DOR is reading it and will show what changes" : "Uploaded — DOR is reading it now");
      onSaved(doc);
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
      title="Upload a document"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Upload
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <button type="button" onClick={() => fileRef.current?.click()} className="flex w-full flex-col items-center rounded-3xl border-2 border-dashed border-linen bg-cream/60 px-4 py-8 text-center hover:border-terra">
          <Upload className="h-6 w-6 text-stone" aria-hidden />
          <span className="mt-2 font-semibold text-ink">{file ? file.name : "Choose a file"}</span>
          <span className="text-sm text-stone">PDF, JPEG or PNG · up to 10 MB</span>
        </button>
        <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" aria-label="Document file" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        <Field label="Title (optional)">{(id) => <input id={id} className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
        <Field label="Type">
          {(id) => (
            <select id={id} className={inputClass} value={type} onChange={(e) => setType(e.target.value)}>
              {Object.entries(DOC_TYPES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          )}
        </Field>
        {error && <ErrorState message={error} compact />}
      </div>
    </Sheet>
  );
}
