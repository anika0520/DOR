import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { requestOtp, saveSession, Session, verifyOtp } from './api';
import { colors, radius, type, fs, themed } from './theme';
import { BigButton, ErrorBanner } from './ui';

export default function LoginScreen({ onLoggedIn }: { onLoggedIn: (s: Session) => void }) {
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [demoCode, setDemoCode] = useState<string | null>(null);

  const digits = phone.replace(/\D/g, '');
  const formatted = phone.trim().startsWith('+') ? `+${digits}` : `+91${digits.slice(-10)}`;

  const submit = async () => {
    setError('');
    if (!sent && digits.length < 10) return setError('Please enter your 10-digit mobile number.');
    if (sent && !/^\d{6}$/.test(otp)) return setError('The code has 6 digits.');
    setBusy(true);
    try {
      if (!sent) {
        const res = await requestOtp(formatted);
        setSent(true);
        if (res.otp) {
          setDemoCode(res.otp);
          setOtp(res.otp);
        }
      } else {
        const session = await verifyOtp(formatted, otp);
        await saveSession(session);
        onLoggedIn(session);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={s.container}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'center' }}>
        <View style={s.logo}>
          <Text style={{ color: colors.cream, fontSize: fs(28), fontWeight: '800' }}>∿</Text>
        </View>
        <Text style={s.brand}>DOR</Text>
        <Text style={s.tagline}>दूरियों के पार, अपनों से जुड़ी एक डोर</Text>
        <Text style={[type.title, { marginTop: 28 }]}>{sent ? 'Enter your code' : 'Welcome'}</Text>
        <Text style={[type.body, { marginBottom: 20 }]}>{sent ? `We sent a 6-digit code to ${formatted}` : 'Sign in with your mobile number.'}</Text>
        {!sent ? (
          <View style={s.phoneRow}>
            <View style={s.prefix}>
              <Text style={{ fontSize: fs(20), fontWeight: '700', color: colors.inkSoft }}>+91</Text>
            </View>
            <TextInput
              style={[s.input, { flex: 1, minWidth: 0, borderTopLeftRadius: 0, borderBottomLeftRadius: 0 }]}
              placeholder="98765 43210"
              keyboardType="phone-pad"
              value={phone}
              onChangeText={setPhone}
              accessibilityLabel="Mobile number"
              autoComplete="tel"
            />
          </View>
        ) : (
          <TextInput
            style={[s.input, { textAlign: 'center', letterSpacing: 10, fontSize: fs(28) }]}
            keyboardType="number-pad"
            maxLength={6}
            value={otp}
            onChangeText={(v) => setOtp(v.replace(/\D/g, ''))}
            accessibilityLabel="One-time code"
            autoComplete="one-time-code"
          />
        )}
        {demoCode && <Text style={[type.small, { marginBottom: 10 }]}>Demo mode: the code is filled in for you.</Text>}
        {!!error && <ErrorBanner message={error} />}
        <BigButton label={sent ? 'Verify & enter DOR' : 'Get OTP'} onPress={submit} loading={busy} />
        {sent && (
          <Pressable onPress={() => { setSent(false); setOtp(''); setDemoCode(null); }} accessibilityRole="button" style={{ padding: 14, alignItems: 'center' }}>
            <Text style={{ color: colors.stone, fontSize: fs(17), fontWeight: '600' }}>Change number</Text>
          </Pressable>
        )}
        <Text style={[type.small, { marginTop: 24, textAlign: 'center' }]}>In danger? Call 112. DOR alerts your family, not emergency services.</Text>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = themed(() => ({
  container: { flex: 1, backgroundColor: colors.cream, paddingHorizontal: 28 },
  logo: { width: 56, height: 56, borderRadius: 18, backgroundColor: colors.terra, alignItems: 'center', justifyContent: 'center' },
  brand: { fontSize: fs(40), fontWeight: '800', color: colors.ink, marginTop: 12 },
  tagline: { fontSize: fs(17), color: colors.stone, marginTop: 2 },
  phoneRow: { flexDirection: 'row', marginBottom: 12 },
  prefix: { backgroundColor: colors.sand, borderWidth: 1, borderColor: colors.linen, borderRightWidth: 0, borderTopLeftRadius: radius.md, borderBottomLeftRadius: radius.md, paddingHorizontal: 16, height: 62, justifyContent: 'center' },
  input: { backgroundColor: colors.white, borderRadius: radius.md, borderWidth: 1, borderColor: colors.linen, paddingHorizontal: 18, height: 62, fontSize: fs(22), color: colors.ink, marginBottom: 12 },
}));
