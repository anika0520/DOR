"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Copy, Home, KeyRound, LogOut, Share2, Users } from "lucide-react";
import { api, clearSession, errorMessage, getSession, homeFor, saveSession, type SessionUser } from "@/lib/api";
import { firstName } from "@/lib/format";
import { Button, Card, cx, ErrorState, Field, FullPageLoader, inputClass, Logo, useToast } from "@/components/dor/ui";

type Mode = "choose" | "create" | "join" | "created";

export default function FamilySetup() {
  const router = useRouter();
  const toast = useToast();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [mode, setMode] = useState<Mode>("choose");
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [code, setCode] = useState("");
  const [created, setCreated] = useState<{ family_id: string; family_name: string; invite_code: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const session = getSession();
    if (!session || !localStorage.getItem("token")) {
      router.replace("/");
      return;
    }
    if (session.family_id) {
      router.replace(homeFor(session));
      return;
    }
    queueMicrotask(() => {
      setUser(session);
      setName(`${session.name.split(/\s+/).slice(-1)[0]} Family`);
    });
  }, [router]);

  if (!user) return <FullPageLoader />;

  const finish = (familyId: string) => {
    const next = { ...user, family_id: familyId };
    saveSession(next);
    router.push(homeFor(next));
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return setError("Give your family a name, e.g. “Sharma Family”.");
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ family_id: string; family_name: string; invite_code: string }>("/family/create", {
        method: "POST",
        json: { name: name.trim(), city: city.trim() || null },
      });
      saveSession({ ...user, family_id: res.family_id });
      setCreated(res);
      setMode("created");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const join = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = code.trim().toUpperCase().replace(/\s+/g, "");
    if (clean.length < 4) return setError("Enter the invite code you were sent, like DOR-7KQ2M9.");
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ family_id: string; family_name: string }>("/family/join", { method: "POST", json: { invite_code: clean } });
      toast(`Welcome to ${res.family_name}`);
      finish(res.family_id);
    } catch (err) {
      setError(errorMessage(err));
      setLoading(false);
    }
  };

  const inviteText = created
    ? `Join ${created.family_name} on DOR so we can look after each other together. Sign in to DOR, choose “Join a family” and enter code ${created.invite_code}.`
    : "";

  return (
    <main className="min-h-screen bg-cream">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-6 py-6">
        <Logo />
        <button
          onClick={() => {
            clearSession();
            router.replace("/");
          }}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-stone hover:text-ink"
        >
          <LogOut className="h-4 w-4" aria-hidden /> Sign out
        </button>
      </header>

      <section className="mx-auto max-w-3xl px-6 pb-16 pt-4">
        <p className="text-sm font-semibold uppercase tracking-wider text-terra-deep">Family setup</p>
        <h1 className="mt-2 font-display text-4xl font-semibold tracking-tight text-ink">
          {mode === "created" ? "Your family is ready" : `Welcome, ${firstName(user.name)}`}
        </h1>
        <p className="mt-2 max-w-xl text-lg text-stone">
          {mode === "created"
            ? "Invite the rest of the family with this code. Parents stay in control of what everyone can see."
            : "DOR works around one family circle — parents and the children who care for them, wherever they live."}
        </p>

        <div className="mt-10">
          {mode === "choose" && (
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                { key: "create" as const, icon: Home, title: "Start a new family", body: "You'll get an invite code to share with parents and siblings." },
                { key: "join" as const, icon: KeyRound, title: "Join with an invite code", body: "Someone already set up your family? Enter their code." },
              ].map((o) => (
                <button
                  key={o.key}
                  onClick={() => {
                    setMode(o.key);
                    setError(null);
                  }}
                  className="group rounded-[2rem] border border-linen bg-white p-7 text-left shadow-card transition hover:-translate-y-0.5 hover:border-terra/50 hover:shadow-lift"
                >
                  <span className="grid h-12 w-12 place-items-center rounded-2xl bg-terra-soft text-terra-deep">
                    <o.icon className="h-6 w-6" aria-hidden />
                  </span>
                  <span className="mt-5 block font-display text-2xl font-semibold text-ink">{o.title}</span>
                  <span className="mt-1 block text-stone">{o.body}</span>
                  <span className="mt-5 inline-flex items-center gap-1 font-semibold text-terra group-hover:gap-2">
                    Continue <ArrowRight className="h-4 w-4 transition-all" aria-hidden />
                  </span>
                </button>
              ))}
            </div>
          )}

          {mode === "create" && (
            <Card className="p-7">
              <form onSubmit={create} className="space-y-5" noValidate>
                <Field label="Family name">{(id) => <input id={id} className={cx(inputClass, "text-lg")} value={name} onChange={(e) => setName(e.target.value)} autoFocus />}</Field>
                <Field label="Parents' city (optional)" hint="Helps DOR show local hospitals and helpers">
                  {(id) => <input id={id} className={inputClass} value={city} onChange={(e) => setCity(e.target.value)} placeholder="Bhubaneswar, Odisha" />}
                </Field>
                {error && <ErrorState message={error} compact />}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Button type="button" variant="ghost" onClick={() => setMode("choose")}>
                    <ArrowLeft className="h-4 w-4" aria-hidden /> Back
                  </Button>
                  <Button type="submit" size="lg" loading={loading}>
                    Create family
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {mode === "join" && (
            <Card className="p-7">
              <form onSubmit={join} className="space-y-5" noValidate>
                <Field label="Invite code" hint="It looks like DOR-7KQ2M9. Ask the family member who set up DOR.">
                  {(id) => (
                    <input
                      id={id}
                      className={cx(inputClass, "text-center font-display text-2xl font-semibold uppercase tracking-[0.25em]")}
                      value={code}
                      onChange={(e) => setCode(e.target.value.toUpperCase())}
                      placeholder="DOR-XXXXXX"
                      autoCapitalize="characters"
                      autoFocus
                      maxLength={20}
                    />
                  )}
                </Field>
                {error && <ErrorState message={error} compact />}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Button type="button" variant="ghost" onClick={() => setMode("choose")}>
                    <ArrowLeft className="h-4 w-4" aria-hidden /> Back
                  </Button>
                  <Button type="submit" size="lg" loading={loading}>
                    <Users className="h-5 w-5" aria-hidden /> Join family
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {mode === "created" && created && (
            <Card className="overflow-hidden">
              <div className="bg-gradient-to-br from-terra to-terra-deep px-7 py-7 text-white">
                <p className="flex items-center gap-2 text-white/80">
                  <Check className="h-4 w-4" aria-hidden /> {created.family_name} created
                </p>
                <p className="mt-4 text-sm uppercase tracking-wider text-white/70">Invite code</p>
                <p className="font-display text-5xl font-semibold tracking-[0.15em]" data-testid="invite-code">
                  {created.invite_code}
                </p>
              </div>
              <div className="flex flex-wrap gap-3 px-7 py-6">
                <Button
                  variant="secondary"
                  onClick={async () => {
                    await navigator.clipboard.writeText(created.invite_code).catch(() => undefined);
                    toast("Invite code copied");
                  }}
                >
                  <Copy className="h-4 w-4" aria-hidden /> Copy code
                </Button>
                <Button
                  variant="secondary"
                  onClick={async () => {
                    if (navigator.share) await navigator.share({ title: "Join our family on DOR", text: inviteText }).catch(() => undefined);
                    else {
                      await navigator.clipboard.writeText(inviteText).catch(() => undefined);
                      toast("Invitation copied — paste it into WhatsApp or SMS");
                    }
                  }}
                >
                  <Share2 className="h-4 w-4" aria-hidden /> Share invitation
                </Button>
                <Button className="ml-auto" size="lg" onClick={() => finish(created.family_id)}>
                  Continue <ArrowRight className="h-5 w-5" aria-hidden />
                </Button>
              </div>
            </Card>
          )}
        </div>
      </section>
    </main>
  );
}
