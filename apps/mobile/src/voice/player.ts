import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Speech from 'expo-speech';
import type { PlaybackStep } from './scheduler';

const TONES: Record<string, number> = {
  'chime.wav': require('../../assets/sounds/chime.wav'),
  'bell.wav': require('../../assets/sounds/bell.wav'),
  'soft.wav': require('../../assets/sounds/soft.wav'),
};

let current: AudioPlayer | null = null;
let cancelled = false;

function playSource(source: number | string, maxMs = 30000): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const player = createAudioPlayer(typeof source === 'string' ? { uri: source } : source);
      current = player;
      const done = () => {
        clearTimeout(timer);
        sub.remove();
        player.remove();
        if (current === player) current = null;
        resolve();
      };
      const timer = setTimeout(done, maxMs);
      const sub = player.addListener('playbackStatusUpdate', (status) => {
        if (status.didJustFinish) done();
      });
      player.play();
    } catch (err) {
      reject(err);
    }
  });
}

function speak(text: string, language = 'en-IN'): Promise<void> {
  return new Promise((resolve) => {
    Speech.speak(text, { language, rate: 0.9, onDone: () => resolve(), onStopped: () => resolve(), onError: () => resolve() });
  });
}

/**
 * Play a reminder: tone, then the family member's own recording, then (only for variable details)
 * the phone's ordinary speech voice. Each step reports what is playing so the screen can label it.
 * Returns false when a recording failed and the phone voice had to stand in.
 */
export async function playSteps(steps: PlaybackStep[], onStep?: (s: PlaybackStep) => void, fallbackText?: string): Promise<boolean> {
  cancelled = false;
  let ok = true;
  await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'duckOthers' }).catch(() => undefined);
  for (const step of steps) {
    if (cancelled) break;
    onStep?.(step);
    try {
      if (step.kind === 'tone') await playSource(TONES[step.value] ?? TONES['chime.wav'], 8000);
      else if (step.kind === 'clip') await playSource(step.value);
      else await speak(step.value);
    } catch {
      ok = false;
      if (step.kind === 'clip' && fallbackText && !cancelled) {
        onStep?.({ kind: 'speech', value: fallbackText, label: 'Phone voice' });
        await speak(fallbackText);
        break;
      }
    }
  }
  return ok;
}

export function stopPlayback(): void {
  cancelled = true;
  Speech.stop();
  try {
    current?.pause();
    current?.remove();
  } catch {
    /* ignore */
  }
  current = null;
}

export async function previewTone(tone: string): Promise<void> {
  stopPlayback();
  cancelled = false;
  await playSource(TONES[`${tone.toLowerCase()}.wav`] ?? TONES['chime.wav'], 8000).catch(() => undefined);
}

export async function previewClip(uri: string): Promise<void> {
  stopPlayback();
  cancelled = false;
  await playSource(uri).catch(() => undefined);
}
