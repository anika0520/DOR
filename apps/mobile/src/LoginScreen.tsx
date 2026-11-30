import React, { useState } from 'react';
import { ActivityIndicator, SafeAreaView, StyleSheet, Text, TextInput, TouchableOpacity } from 'react-native';
import { requestOtp, verifyOtp, saveSession, Session } from './api';

export default function LoginScreen({ onLoggedIn }: { onLoggedIn: (s: Session) => void }) {
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const formatted = phone.startsWith('+') ? phone : `+91${phone.replace(/\D/g, '')}`;

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      if (!sent) {
        await requestOtp(formatted);
        setSent(true);
      } else {
        const session = await verifyOtp(formatted, otp);
        await saveSession(session);
        onLoggedIn(session);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    }
    setBusy(false);
  };

  return (
    <SafeAreaView style={s.container}>
      <Text style={s.title}>DOR</Text>
      <Text style={s.sub}>Sign in with your mobile number</Text>
      <TextInput
        style={s.input}
        placeholder="Mobile number"
        keyboardType="phone-pad"
        value={phone}
        onChangeText={setPhone}
        editable={!sent}
        accessibilityLabel="Mobile number"
      />
      {sent && (
        <TextInput
          style={s.input}
          placeholder="6-digit OTP"
          keyboardType="number-pad"
          maxLength={6}
          value={otp}
          onChangeText={setOtp}
          accessibilityLabel="One-time password"
        />
      )}
      {!!error && <Text style={s.error}>{error}</Text>}
      <TouchableOpacity style={s.button} onPress={submit} disabled={busy} accessibilityRole="button">
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>{sent ? 'Verify' : 'Send OTP'}</Text>}
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FDFBF7', justifyContent: 'center', padding: 32 },
  title: { fontSize: 44, fontWeight: '800', color: '#E85D3F', marginBottom: 8 },
  sub: { fontSize: 18, color: '#8C857B', marginBottom: 32 },
  input: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#E6E2D6', padding: 18, fontSize: 20, marginBottom: 16 },
  error: { color: '#EF4444', marginBottom: 12, fontSize: 16 },
  button: { backgroundColor: '#E85D3F', borderRadius: 100, paddingVertical: 18, alignItems: 'center' },
  buttonText: { color: '#fff', fontSize: 20, fontWeight: '700' },
});
