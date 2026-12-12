import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { NavigationContainer, createNavigationContainerRef, DefaultTheme, type NavigationState } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { apiJson, clearSession, loadSession, saveSession, Session, setUnauthorizedHandler } from './src/api';
import LoginScreen from './src/LoginScreen';
import { clearStore } from './src/lib/store';
import { PrefsProvider, usePrefs } from './src/lib/prefs';
import { usePresence } from './src/lib/presence';
import { SessionProvider } from './src/lib/session';
import type { RootStack } from './src/navigation';
import { registerPush } from './src/push';
import AlarmScreen from './src/screens/AlarmScreen';
import AskDorScreen from './src/screens/AskDorScreen';
import FamilyScreen from './src/screens/FamilyScreen';
import FamilyVoiceScreen from './src/screens/FamilyVoiceScreen';
import HealthScreen from './src/screens/HealthScreen';
import HelpScreen from './src/screens/HelpScreen';
import HomeScreen from './src/screens/HomeScreen';
import MedicinesScreen from './src/screens/MedicinesScreen';
import PrivacyScreen from './src/screens/PrivacyScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import SosScreen from './src/screens/SosScreen';
import { colors, type, fs } from './src/theme';
import { BigButton, ErrorBanner, Loading } from './src/ui';
import { AlarmBridge } from './src/voice/AlarmBridge';
import { clearAlarms, configureNotifications } from './src/voice/alarmService';
import { clearVoiceCache } from './src/voice/cache';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator<RootStack>();
export const navRef = createNavigationContainerRef<RootStack>();

const TAB_ICON: Record<string, string> = { Home: '🏠', Medicines: '💊', 'Ask DOR': '✨', Family: '💌', 'Family Voice': '🎙️' };
const TAB_LABEL: Record<string, string> = { Home: 'nav.home', Medicines: 'nav.medicines', 'Ask DOR': 'nav.ask', Family: 'nav.family', 'Family Voice': 'nav.voice' };

function Tabs() {
  const { t } = usePrefs();
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.terraDeep,
        tabBarInactiveTintColor: colors.stone,
        tabBarLabel: t(TAB_LABEL[route.name]),
        tabBarLabelStyle: { fontSize: fs(13), fontWeight: '700' },
        tabBarStyle: { height: 76, paddingTop: 6, paddingBottom: 10, backgroundColor: colors.white, borderTopColor: colors.linen },
        tabBarIcon: () => <Text style={{ fontSize: fs(24) }}>{TAB_ICON[route.name]}</Text>,
      })}
    >
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Medicines" component={MedicinesScreen} />
      <Tab.Screen name="Ask DOR" component={AskDorScreen} />
      <Tab.Screen name="Family" component={FamilyScreen} />
      <Tab.Screen name="Family Voice" component={FamilyVoiceScreen} options={{ tabBarAccessibilityLabel: 'Family Voice' }} />
    </Tab.Navigator>
  );
}

function ParentApp({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  return (
    <SessionProvider session={session} onSignOut={onSignOut}>
      <PrefsProvider session={session}>
        <ParentNavigator session={session} />
      </PrefsProvider>
    </SessionProvider>
  );
}

function ParentNavigator({ session }: { session: Session }) {
  const ref = useRef(navRef);
  const { t, version } = usePrefs();
  // Display changes remount the navigator (key) so every screen restyles; the saved state keeps the parent where they were.
  const navState = useRef<NavigationState | undefined>(undefined);
  usePresence(session.token, session.familyId as string);
  const theme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: colors.cream, primary: colors.terra } };
  return (
      <NavigationContainer key={version} ref={navRef} theme={theme} initialState={navState.current} onStateChange={(s) => { navState.current = s; }}>
        <AlarmBridge navRef={ref.current} />
        <Stack.Navigator screenOptions={{ headerTintColor: colors.ink, headerStyle: { backgroundColor: colors.cream }, headerTitleStyle: { fontSize: fs(20), fontWeight: '700' } }}>
          <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
          <Stack.Screen name="Sos" component={SosScreen} options={{ presentation: 'modal', title: 'SOS' }} />
          <Stack.Screen name="Alarm" component={AlarmScreen} options={{ presentation: 'fullScreenModal', headerShown: false }} />
          <Stack.Screen name="Help" component={HelpScreen} options={{ title: t('nav.help') }} />
          <Stack.Screen name="Privacy" component={PrivacyScreen} options={{ title: t('nav.privacy') }} />
          <Stack.Screen name="Health" component={HealthScreen} options={{ title: t('nav.health') }} />
          <Stack.Screen name="Settings" component={SettingsScreen} options={{ title: t('nav.settings') }} />
        </Stack.Navigator>
      </NavigationContainer>
  );
}

/** Shown until the account belongs to a family (or if a child signs in to the parent app). */
function Gate({ session, onJoined, onSignOut }: { session: Session; onJoined: (s: Session) => void; onSignOut: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isChild = session.role !== 'PARENT';
  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiJson<{ family_id: string }>('/family/join', session.token, { method: 'POST', json: { invite_code: code.trim().toUpperCase() } });
      const next = { ...session, familyId: res.family_id };
      await saveSession(next);
      onJoined(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not join');
    } finally {
      setBusy(false);
    }
  };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.cream, padding: 28, justifyContent: 'center' }}>
      <Text style={type.hero}>{isChild ? 'This app is for parents' : 'Join your family'}</Text>
      <Text style={[type.body, { marginVertical: 12 }]}>
        {isChild ? 'Use the DOR family dashboard on the web to look after your parents, record your Family Voice and manage care.' : 'Ask your son or daughter for the family invite code, like DOR-7KQ2M9.'}
      </Text>
      {!isChild && (
        <>
          <TextInput value={code} onChangeText={setCode} autoCapitalize="characters" placeholder="DOR-XXXXXX" accessibilityLabel="Invite code" style={{ height: 64, backgroundColor: colors.white, borderRadius: 18, borderWidth: 1, borderColor: colors.linen, fontSize: fs(24), textAlign: 'center', letterSpacing: 4, marginBottom: 10 }} />
          {error ? <ErrorBanner message={error} /> : null}
          <BigButton label="Join family" loading={busy} disabled={code.trim().length < 4} onPress={join} />
        </>
      )}
      <BigButton label="Sign out" variant="ghost" onPress={onSignOut} />
    </SafeAreaView>
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [booting, setBooting] = useState(true);

  const signOut = useCallback(async () => {
    await clearAlarms().catch(() => undefined);
    clearVoiceCache();
    clearStore();
    await clearSession();
    setSession(null);
  }, []);

  useEffect(() => {
    void configureNotifications();
    loadSession()
      .then(setSession)
      .finally(() => setBooting(false));
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => void signOut());
    return () => setUnauthorizedHandler(null);
  }, [signOut]);

  useEffect(() => {
    if (session?.familyId && session.role === 'PARENT') registerPush(session.token).catch(() => undefined);
  }, [session]);

  let content: React.ReactNode;
  if (booting) content = <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.cream }}><Loading label="Opening DOR…" /></View>;
  else if (!session) content = <LoginScreen onLoggedIn={setSession} />;
  else if (!session.familyId || session.role !== 'PARENT') content = <Gate session={session} onJoined={setSession} onSignOut={signOut} />;
  else content = <ParentApp session={session} onSignOut={signOut} />;

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {content}
    </SafeAreaProvider>
  );
}
