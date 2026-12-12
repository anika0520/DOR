import { useCallback, useState } from 'react';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';

/**
 * Small hook around expo-audio's recorder (m4a/AAC). Used for voice notes and for speaking to Ask DOR.
 * Returns the local file URI after stopping.
 */
export function useVoiceRecorder() {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = useCallback(async () => {
    setError(null);
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setError('Microphone permission is off. You can type instead, or allow the microphone in Settings.');
      return false;
    }
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
    setRecording(true);
    return true;
  }, [recorder]);

  const stop = useCallback(async (): Promise<string | null> => {
    if (!recording) return null;
    await recorder.stop();
    setRecording(false);
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
    return recorder.uri;
  }, [recorder, recording]);

  return { recording, error, start, stop };
}

export function audioFormData(uri: string, field = 'audio'): FormData {
  const fd = new FormData();
  // React Native's FormData accepts { uri, name, type } file descriptors.
  fd.append(field, { uri, name: 'recording.m4a', type: 'audio/mp4' } as unknown as Blob);
  return fd;
}
