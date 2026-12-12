import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as Speech from 'expo-speech';
import { apiJson, type Session } from '../api';
import { isLang, speechLang, translate, type Lang } from '../i18n';
import { applyAppearance, SCALE_MAX, SCALE_MIN } from '../theme';
import { readJson, writeJson } from './store';

/** Parent display preferences: language, text size, high contrast, and reading text aloud. */
interface Prefs {
  lang: Lang;
  setLang: (l: Lang) => void;
  scale: number;
  setScale: (n: number) => void;
  contrast: boolean;
  setContrast: (on: boolean) => void;
  /** Bumps whenever appearance changes; the navigator remounts on it so every screen restyles. */
  version: number;
  t: (key: string, vars?: Record<string, string | number>) => string;
  speaking: boolean;
  speak: (text: string) => void;
  stopSpeaking: () => void;
}

const Ctx = createContext<Prefs | null>(null);
const KEY = 'display-prefs';

export function PrefsProvider({ session, children }: { session: Session; children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>('en');
  const [scale, setScaleState] = useState(1);
  const [contrast, setContrastState] = useState(false);
  const [version, setVersion] = useState(0);
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    let alive = true;
    void readJson<{ lang?: string; scale?: number; contrast?: boolean }>(KEY).then(async (saved) => {
      if (!alive) return;
      if (saved?.scale) setScaleState(Math.min(SCALE_MAX, Math.max(SCALE_MIN, saved.scale)));
      if (saved?.contrast) setContrastState(true);
      if (isLang(saved?.lang)) setLangState(saved.lang);
      else {
        // First run on this phone: use the language saved on the account (e.g. Hindi for Meena).
        const me = await apiJson<{ language_preference?: string }>('/auth/me', session.token).catch(() => null);
        if (alive && isLang(me?.language_preference)) setLangState(me.language_preference);
      }
    });
    return () => {
      alive = false;
    };
  }, [session.token]);

  useEffect(() => {
    applyAppearance({ scale, contrast });
    setVersion((v) => v + 1);
  }, [scale, contrast]);

  const persist = useCallback((patch: Record<string, unknown>) => {
    void readJson<Record<string, unknown>>(KEY).then((cur) => writeJson(KEY, { ...(cur || {}), ...patch }));
  }, []);

  const setLang = useCallback(
    (l: Lang) => {
      setLangState(l);
      persist({ lang: l });
      apiJson('/auth/me', session.token, { method: 'PATCH', json: { language_preference: l } }).catch(() => undefined);
    },
    [persist, session.token],
  );
  const setScale = useCallback(
    (n: number) => {
      const v = Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(n * 100) / 100));
      setScaleState(v);
      persist({ scale: v });
    },
    [persist],
  );
  const setContrast = useCallback(
    (on: boolean) => {
      setContrastState(on);
      persist({ contrast: on });
    },
    [persist],
  );

  const stopSpeaking = useCallback(() => {
    Speech.stop();
    setSpeaking(false);
  }, []);
  const speak = useCallback(
    (text: string) => {
      Speech.stop();
      if (!text.trim()) return;
      setSpeaking(true);
      Speech.speak(text, { language: speechLang(lang), rate: 0.9, onDone: () => setSpeaking(false), onStopped: () => setSpeaking(false), onError: () => setSpeaking(false) });
    },
    [lang],
  );
  useEffect(() => () => void Speech.stop(), []);

  const t = useCallback((key: string, vars?: Record<string, string | number>) => translate(lang, key, vars), [lang]);
  const value = useMemo(
    () => ({ lang, setLang, scale, setScale, contrast, setContrast, version, t, speaking, speak, stopSpeaking }),
    [lang, setLang, scale, setScale, contrast, setContrast, version, t, speaking, speak, stopSpeaking],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const FALLBACK: Prefs = {
  lang: 'en',
  setLang: () => undefined,
  scale: 1,
  setScale: () => undefined,
  contrast: false,
  setContrast: () => undefined,
  version: 0,
  t: (k, v) => translate('en', k, v),
  speaking: false,
  speak: () => undefined,
  stopSpeaking: () => undefined,
};

export function usePrefs(): Prefs {
  return useContext(Ctx) || FALLBACK;
}
