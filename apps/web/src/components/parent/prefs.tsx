"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { isLang, speechLang, translate, type Lang } from "@/lib/i18n";

/** Parent Mode display preferences: language, text size, contrast, and reading the page aloud. */
interface Prefs {
  lang: Lang;
  setLang: (lang: Lang) => void;
  scale: number;
  setScale: (scale: number) => void;
  contrast: boolean;
  setContrast: (on: boolean) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
  reading: boolean;
  canRead: boolean;
  readAloud: (root?: HTMLElement | null) => void;
  stopReading: () => void;
}

const Ctx = createContext<Prefs | null>(null);

export const SCALE_MIN = 0.9;
export const SCALE_MAX = 1.5;
const KEYS = { lang: "dor-lang", scale: "dor-scale", contrast: "dor-contrast" };

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the choice still applies for this visit */
  }
}

/** Text the page shows, minus things that should not be spoken (icons, hidden UI, the reader button itself). */
function speakableText(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("[aria-hidden='true'], script, style, [data-no-read], svg").forEach((el) => el.remove());
  return (clone.innerText || clone.textContent || "").replace(/\s+\n/g, "\n").replace(/\n{2,}/g, "\n").trim();
}

export function ParentPrefsProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");
  const [scale, setScaleState] = useState(1);
  const [contrast, setContrastState] = useState(false);
  const [reading, setReading] = useState(false);
  const [canRead, setCanRead] = useState(false);

  // Load saved choices: this device first, then the language saved on the account.
  useEffect(() => {
    queueMicrotask(() => {
      const savedScale = Number(read(KEYS.scale));
      if (savedScale >= SCALE_MIN && savedScale <= SCALE_MAX) setScaleState(savedScale);
      else if (read("dor-big-text") === "1") setScaleState(1.15); // earlier "bigger text" switch
      setContrastState(read(KEYS.contrast) === "1");
      const savedLang = read(KEYS.lang);
      if (isLang(savedLang)) setLangState(savedLang);
      setCanRead(typeof window !== "undefined" && "speechSynthesis" in window);
    });
    if (!isLang(read(KEYS.lang))) {
      api<{ language_preference?: string }>("/auth/me")
        .then((me) => {
          if (isLang(me.language_preference)) setLangState(me.language_preference);
        })
        .catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--dor-scale", String(scale));
    root.dataset.contrast = contrast ? "high" : "normal";
    root.lang = lang;
    return () => {
      root.style.setProperty("--dor-scale", "1");
      delete root.dataset.contrast;
      root.lang = "en";
    };
  }, [scale, contrast, lang]);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    write(KEYS.lang, next);
    api("/auth/me", { method: "PATCH", json: { language_preference: next } }).catch(() => undefined);
  }, []);
  const setScale = useCallback((next: number) => {
    const clamped = Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(next * 100) / 100));
    setScaleState(clamped);
    write(KEYS.scale, String(clamped));
  }, []);
  const setContrast = useCallback((on: boolean) => {
    setContrastState(on);
    write(KEYS.contrast, on ? "1" : "0");
  }, []);

  const stopReading = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    setReading(false);
  }, []);

  const readAloud = useCallback(
    (root?: HTMLElement | null) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
      const el = root || document.querySelector("main");
      if (!el) return;
      const text = speakableText(el as HTMLElement);
      if (!text) return;
      window.speechSynthesis.cancel();
      const code = speechLang(lang);
      const voices = window.speechSynthesis.getVoices();
      const voice = voices.find((v) => v.lang === code) || voices.find((v) => v.lang.startsWith(code.slice(0, 2)));
      // Long pages are split into sentences so browsers don't cut speech off part-way.
      const parts = text.split(/(?<=[.!?।])\s+|\n+/).map((p) => p.trim()).filter(Boolean);
      parts.forEach((part, i) => {
        const u = new SpeechSynthesisUtterance(part);
        u.lang = voice?.lang || code;
        if (voice) u.voice = voice;
        u.rate = 0.9;
        if (i === parts.length - 1) {
          u.onend = () => setReading(false);
          u.onerror = () => setReading(false);
        }
        window.speechSynthesis.speak(u);
      });
      setReading(true);
    },
    [lang],
  );

  // Stop speaking when leaving Parent Mode.
  useEffect(() => () => stopReading(), [stopReading]);

  const t = useCallback((key: string, vars?: Record<string, string | number>) => translate(lang, key, vars), [lang]);
  const value = useMemo(
    () => ({ lang, setLang, scale, setScale, contrast, setContrast, t, reading, canRead, readAloud, stopReading }),
    [lang, setLang, scale, setScale, contrast, setContrast, t, reading, canRead, readAloud, stopReading],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const FALLBACK: Prefs = {
  lang: "en",
  setLang: () => undefined,
  scale: 1,
  setScale: () => undefined,
  contrast: false,
  setContrast: () => undefined,
  t: (key, vars) => translate("en", key, vars),
  reading: false,
  canRead: false,
  readAloud: () => undefined,
  stopReading: () => undefined,
};

/** Outside Parent Mode (e.g. shared components on the child dashboard) this quietly falls back to English. */
export function usePrefs(): Prefs {
  return useContext(Ctx) || FALLBACK;
}
