"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, HeartHandshake, Lock, ShieldCheck } from "lucide-react";
import { api, errorMessage, getSession, homeFor, saveSession, type SessionUser } from "@/lib/api";
import { Button, cx, ErrorState, Field, inputClass, Logo } from "@/components/dor/ui";

const DEMO_ACCOUNTS = [
  { phone: "9999999999", name: "Meena Sharma", label: "Mother · Bhubaneswar", experience: "Parent home" },
  { phone: "8888888888", name: "Anika Sharma", label: "Daughter · Bengaluru", experience: "Family dashboard" },
  { phone: "7777777777", name: "Rohan Sharma", label: "Son · Pune", experience: "Family dashboard" },
];

export default function SignIn() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [isNew, setIsNew] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState<"PARENT" | "CHILD">("CHILD");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [demo, setDemo] = useState(false);

  useEffect(() => {
    const existing = getSession();
    if (existing && localStorage.getItem("token")) {
      router.replace(homeFor(existing));
      return;
    }
    if (new URLSearchParams(window.location.search).get("expired")) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNotice("Your session ended. Please sign in again.");
    }
    api<{ demo_mode: boolean }>("/capabilities")
      .then((c) => setDemo(Boolean(c.demo_mode)))
      .catch(() => setDemo(false));
  }, [router]);

  const requestOtp = async (e?: React.FormEvent, phoneOverride?: string) => {
    e?.preventDefault();
    const value = (phoneOverride ?? phone).trim();
    if (!/^\+?\d[\d\s-]{8,}$/.test(value)) {
      setError("Please enter a valid mobile number.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ otp?: string; is_demo?: boolean }>("/auth/login", { method: "POST", json: { phone: value } });
      if (res.otp) setOtp(res.otp);
      setStep("otp");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(otp)) {
      setError("The code has 6 digits.");
      return;
    }
    if (isNew && name.trim().length < 2) {
      setError("Please tell us your name.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const body: Record<string, string> = { phone: phone.trim(), otp };
      if (isNew) {
        body.name = name.trim();
        body.role = role;
      }
      const user = await api<SessionUser>("/auth/verify", { method: "POST", json: body });
      saveSession(user);
      router.push(homeFor(user));
    } catch (err) {
      setError(errorMessage(err));
      setLoading(false);
    }
  };

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-ink px-14 py-12 text-cream lg:flex lg:flex-col lg:justify-between">
        <Logo light />
        <div className="relative z-10 max-w-lg">
          <p className="mb-5 text-lg text-cream/70">दूरियों के पार, अपनों से जुड़ी एक डोर</p>
          <h1 className="font-display text-5xl font-semibold leading-[1.08] tracking-tight">
            A way to be there,
            <br />
            <span className="text-[#f0a48f]">even when you can&apos;t be there.</span>
          </h1>
          <ul className="mt-10 space-y-5 text-cream/85">
            {[
              { icon: HeartHandshake, title: "Parents stay independent", body: "Simple, voice-first help in Hindi, English or Hinglish." },
              { icon: ShieldCheck, title: "Children stay informed", body: "A calm daily picture built from real events — not guesses." },
              { icon: Lock, title: "Parents stay in control", body: "Pause or limit what anyone can see, any time." },
            ].map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex gap-4">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/10">
                  <Icon className="h-5 w-5" aria-hidden />
                </span>
                <span>
                  <span className="block font-semibold text-cream">{title}</span>
                  <span className="text-sm text-cream/70">{body}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative z-10 text-sm text-cream/50">DOR never contacts emergency services on your behalf. In danger, call 112.</p>
        <svg className="pointer-events-none absolute -bottom-24 -right-24 h-[34rem] w-[34rem] opacity-[0.08]" viewBox="0 0 200 200" aria-hidden>
          <path d="M10 120c40-70 70-70 90 0s50 70 90 0" fill="none" stroke="#fbf7f1" strokeWidth="10" strokeLinecap="round" />
        </svg>
      </section>

      <section className="flex flex-col justify-center px-6 py-10 sm:px-12">
        <div className="mx-auto w-full max-w-md">
          <div className="mb-10 lg:hidden">
            <Logo />
            <p className="mt-4 font-display text-2xl font-semibold leading-tight text-ink">A way to be there, even when you can&apos;t be there.</p>
          </div>

          <h2 className="font-display text-3xl font-semibold tracking-tight text-ink">{step === "phone" ? "Sign in to your family" : "Enter your code"}</h2>
          <p className="mt-2 text-stone">
            {step === "phone" ? "We'll send a one-time code to your mobile." : `We sent a 6-digit code to ${phone}.`}
          </p>

          {notice && <p className="mt-5 rounded-2xl bg-amber-soft px-4 py-3 text-sm font-medium text-amber">{notice}</p>}

          {step === "phone" ? (
            <form onSubmit={requestOtp} className="mt-8 space-y-5" noValidate>
              <Field label="Mobile number">
                {(id) => (
                  <div className="flex">
                    <span className="grid place-items-center rounded-l-2xl border border-r-0 border-linen bg-sand px-4 font-semibold text-ink-soft">+91</span>
                    <input
                      id={id}
                      inputMode="tel"
                      autoComplete="tel"
                      className={cx(inputClass, "rounded-l-none text-lg tracking-wide")}
                      placeholder="98765 43210"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                  </div>
                )}
              </Field>
              {error && <ErrorState message={error} compact />}
              <Button type="submit" size="lg" className="w-full" loading={loading}>
                Get OTP
              </Button>
            </form>
          ) : (
            <form onSubmit={verify} className="mt-8 space-y-5" noValidate>
              <Field label="One-time code">
                {(id) => (
                  <input
                    id={id}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    className={cx(inputClass, "text-center text-2xl font-semibold tracking-[0.5em]")}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                  />
                )}
              </Field>

              <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-linen px-4 py-3">
                <input type="checkbox" className="h-5 w-5 accent-[#c4553b]" checked={isNew} onChange={(e) => setIsNew(e.target.checked)} />
                <span className="text-sm font-medium text-ink">I&apos;m new to DOR</span>
              </label>
              {isNew && (
                <div className="space-y-4 rounded-3xl bg-cream p-4">
                  <Field label="Your name">{(id) => <input id={id} className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />}</Field>
                  <fieldset>
                    <legend className="mb-2 text-sm font-semibold text-ink">I am a…</legend>
                    <div className="grid grid-cols-2 gap-2">
                      {([
                        ["PARENT", "Parent", "I want simple help"],
                        ["CHILD", "Son / daughter", "I care from afar"],
                      ] as const).map(([value, label, hint]) => (
                        <label key={value} className={cx("cursor-pointer rounded-2xl border px-4 py-3", role === value ? "border-terra bg-white" : "border-linen bg-white/60")}>
                          <input type="radio" name="role" className="sr-only" checked={role === value} onChange={() => setRole(value)} />
                          <span className="block font-semibold text-ink">{label}</span>
                          <span className="text-xs text-stone">{hint}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </div>
              )}

              {error && <ErrorState message={error} compact />}
              <Button type="submit" size="lg" className="w-full" loading={loading}>
                Verify &amp; enter DOR
              </Button>
              <div className="flex justify-between text-sm">
                <button type="button" onClick={() => { setStep("phone"); setOtp(""); setError(null); }} className="inline-flex items-center gap-1 font-semibold text-stone hover:text-ink">
                  <ArrowLeft className="h-4 w-4" aria-hidden /> Change number
                </button>
                <button type="button" onClick={() => requestOtp()} className="font-semibold text-terra hover:text-terra-deep" disabled={loading}>
                  Resend code
                </button>
              </div>
            </form>
          )}

          {demo && step === "phone" && (
            <div className="mt-10">
              <p className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-stone">
                <span className="rounded-full bg-amber-soft px-2 py-0.5 text-amber">Demo mode</span> Try the Sharma family
              </p>
              <div className="grid gap-2">
                {DEMO_ACCOUNTS.map((a) => (
                  <button
                    key={a.phone}
                    onClick={() => {
                      setPhone(a.phone);
                      void requestOtp(undefined, a.phone);
                    }}
                    className="flex items-center justify-between rounded-2xl border border-linen bg-white px-4 py-3 text-left transition hover:border-terra hover:shadow-card"
                  >
                    <span>
                      <span className="block font-semibold text-ink">{a.name}</span>
                      <span className="text-sm text-stone">{a.label}</span>
                    </span>
                    <span className="text-xs font-semibold text-terra">{a.experience} →</span>
                  </button>
                ))}
              </div>
              <p className="mt-3 text-xs text-stone">Demo data is fictional. Codes are shown on screen only in demo mode.</p>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
