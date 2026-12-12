/**
 * DOR design tokens (mirrors apps/web/src/app/globals.css). Status colours carry meaning only.
 *
 * `colors` and `type` are live objects: Display settings (text size, high contrast) rewrite them in
 * place via applyAppearance(), every module stylesheet registered with themed() is rebuilt, and the
 * app remounts its navigator so screens pick up the new values. Font sizes go through fs().
 */
import { StyleSheet } from 'react-native';

const BASE_COLORS = {
  cream: '#fbf7f1',
  sand: '#f4ede3',
  linen: '#e9e0d3',
  stone: '#7a7266',
  ink: '#1d2230',
  inkSoft: '#464c5b',
  terra: '#c4553b',
  terraDeep: '#a3402a',
  terraSoft: '#f8e6de',
  sage: '#3f7a55',
  sageSoft: '#e4f0e7',
  amber: '#a86a12',
  amberSoft: '#fbefd6',
  crimson: '#b42318',
  crimsonSoft: '#fde8e5',
  sky: '#2f6a8f',
  skySoft: '#e2eef6',
  white: '#ffffff',
};

const CONTRAST_COLORS: typeof BASE_COLORS = {
  cream: '#ffffff',
  sand: '#f0f0f0',
  linen: '#5c5c5c',
  stone: '#2e2e2e',
  ink: '#000000',
  inkSoft: '#111111',
  terra: '#8f2a12',
  terraDeep: '#6e1e0b',
  terraSoft: '#ffe3d6',
  sage: '#145a2c',
  sageSoft: '#d9f2e1',
  amber: '#6b4000',
  amberSoft: '#fff0c7',
  crimson: '#9b0d05',
  crimsonSoft: '#ffe0dc',
  sky: '#0b4a72',
  skySoft: '#dcecf8',
  white: '#ffffff',
};

export const colors = { ...BASE_COLORS };

export const SCALE_MIN = 0.9;
export const SCALE_MAX = 1.5;
let scale = 1;

/** Scale a font size by the parent's text-size choice. */
export function fs(size: number): number {
  return Math.round(size * scale);
}

function buildType() {
  return {
    hero: { fontSize: fs(34), fontWeight: '700' as const, color: colors.ink, letterSpacing: -0.5 },
    title: { fontSize: fs(26), fontWeight: '700' as const, color: colors.ink },
    heading: { fontSize: fs(21), fontWeight: '700' as const, color: colors.ink },
    body: { fontSize: fs(18), color: colors.inkSoft, lineHeight: fs(26) },
    label: { fontSize: fs(16), fontWeight: '600' as const, color: colors.ink },
    small: { fontSize: fs(15), color: colors.stone },
  };
}

/** Parent-first type scale: large by default, never below 15pt for body text. */
export const type = buildType();

export const radius = { sm: 12, md: 18, lg: 24, xl: 32 };
export const shadow = {
  shadowColor: '#1d2230',
  shadowOpacity: 0.08,
  shadowRadius: 18,
  shadowOffset: { width: 0, height: 8 },
  elevation: 3,
};

const rebuilders: Array<() => void> = [];

/**
 * A module stylesheet that follows Display settings: `const s = themed(() => ({ ... }))` and use `s.card`
 * as with StyleSheet.create. Reads go through a proxy to the latest build.
 */
export function themed<T extends StyleSheet.NamedStyles<T>>(make: () => T): T {
  let current = StyleSheet.create(make());
  rebuilders.push(() => {
    current = StyleSheet.create(make());
  });
  return new Proxy({} as T, { get: (_t, key) => (current as Record<string | symbol, unknown>)[key] });
}

export function applyAppearance(next: { scale: number; contrast: boolean }) {
  scale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, next.scale));
  Object.assign(colors, next.contrast ? CONTRAST_COLORS : BASE_COLORS);
  Object.assign(type, buildType());
  rebuilders.forEach((r) => r());
}
