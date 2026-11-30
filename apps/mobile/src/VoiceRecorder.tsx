import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, ActivityIndicator, Animated } from 'react-native';
import { Audio } from 'expo-av';
import { API_URL } from './api';

interface VoiceRecorderProps {
  familyId: string;
  token?: string | null;
  onTranscript: (text: string) => void;
}

export default function VoiceRecorder({ familyId, token, onTranscript }: VoiceRecorderProps) {
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [duration, setDuration] = useState(0);
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (recording) {
        recording.stopAndUnloadAsync().catch(() => {});
      }
    };
  }, [recording]);

  useEffect(() => {
    if (isRecording) {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 1.25,
            duration: 600,
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 1,
            duration: 600,
            useNativeDriver: true,
          }),
        ])
      ).start();
    } else {
      pulseAnim.setValue(1);
    }
  }, [isRecording, pulseAnim]);

  const startRecording = async () => {
    try {
      const permission = await Audio.requestPermissionsAsync();
      if (!permission.granted) {
        alert("Microphone permission is required to speak with DOR.");
        return;
      }

      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });

      const { recording: newRecording } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );

      setRecording(newRecording);
      setIsRecording(true);
      setDuration(0);

      timerRef.current = setInterval(() => {
        setDuration(prev => prev + 1);
      }, 1000);
    } catch (err) {
      console.error("Failed to start recording", err);
      alert("Could not start recording. Please try typing your message.");
    }
  };

  const stopRecording = async () => {
    if (!recording) return;

    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    setIsRecording(false);
    setProcessing(true);

    try {
      await recording.stopAndUnloadAsync();
      const uri = recording.getURI();
      setRecording(null);

      if (!uri) {
        setProcessing(false);
        return;
      }

      // Upload audio to the backend STT endpoint
      const formData = new FormData();
      formData.append('audio', {
        uri,
        name: 'voice_input.m4a',
        type: 'audio/m4a',
      } as any);

      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(`${API_URL}/family/${familyId}/voice/stt`, {
        method: 'POST',
        headers,
        body: formData,
      });

      if (res.ok) {
        const data = await res.json();
        if (data.text && data.text.trim()) {
          onTranscript(data.text.trim());
        } else {
          alert("Could not clearly hear that. Please try again.");
        }
      } else {
        // Fallback: If external STT is not configured, inform parent gracefully
        const err = await res.json().catch(() => ({}));
        alert(err.detail || "Voice processing is currently in offline mode. Please type your message.");
      }
    } catch (err) {
      console.error("Audio upload error", err);
      alert("Network error sending voice note.");
    } finally {
      setProcessing(false);
      setDuration(0);
    }
  };

  return (
    <View style={styles.container}>
      <Animated.View style={{ transform: [{ scale: pulseAnim }] }}>
        <TouchableOpacity
          style={[styles.micButton, isRecording && styles.micButtonRecording]}
          onPress={isRecording ? stopRecording : startRecording}
          disabled={processing}
          accessibilityLabel={isRecording ? "Stop voice recording" : "Start speaking to DOR"}
          accessibilityRole="button"
        >
          {processing ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.micIcon}>{isRecording ? "⏹" : "🎙"}</Text>
          )}
        </TouchableOpacity>
      </Animated.View>

      <Text style={styles.statusText}>
        {processing
          ? "Processing your voice note..."
          : isRecording
          ? `Listening (${duration}s) · Tap to finish`
          : "Tap the mic and speak in Hindi or English"}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 20,
  },
  micButton: {
    width: 90,
    height: 90,
    borderRadius: 45,
    backgroundColor: '#E85D3F',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#E85D3F',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 8,
  },
  micButtonRecording: {
    backgroundColor: '#DC2626',
    shadowColor: '#DC2626',
  },
  micIcon: {
    fontSize: 40,
    color: '#FFFFFF',
  },
  statusText: {
    marginTop: 16,
    fontSize: 15,
    fontWeight: '600',
    color: '#8C857B',
    textAlign: 'center',
  },
});
