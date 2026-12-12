import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import App from '../App';
import { Session } from '../src/api';
import { SessionProvider } from '../src/lib/session';
import { writeJson } from '../src/lib/store';
import AlarmScreen from '../src/screens/AlarmScreen';
import FamilyVoiceScreen from '../src/screens/FamilyVoiceScreen';
import HealthScreen from '../src/screens/HealthScreen';
import HelpScreen from '../src/screens/HelpScreen';
import HomeScreen from '../src/screens/HomeScreen';
import SettingsScreen from '../src/screens/SettingsScreen';
import { PrefsProvider } from '../src/lib/prefs';
import { type as typeScale } from '../src/theme';
import SosScreen from '../src/screens/SosScreen';
import { calls, online, resetFetch, route } from './fetchMock';

const session: Session = { token: 't', userId: 'u-parent', name: 'Meena Sharma', role: 'PARENT', familyId: 'fam1' };
const Stack = createNativeStackNavigator();

function withProviders(Component: React.ComponentType, params?: object) {
  return (
    <SessionProvider session={session} onSignOut={() => undefined}>
      <PrefsProvider session={session}>
      <NavigationContainer>
        <Stack.Navigator>
          <Stack.Screen name="Screen" component={Component} initialParams={params} options={{ headerShown: false }} />
          <Stack.Screen name="Sos" component={SosScreen} />
          <Stack.Screen name="Alarm" component={AlarmScreen} />
        </Stack.Navigator>
      </NavigationContainer>
      </PrefsProvider>
    </SessionProvider>
  );
}

const settings = {
  enabled: true, default_profile_id: null, category_profiles: { MEDICATION: 'p1', APPOINTMENT: null, FAMILY_REMINDER: null, CHECK_IN: null },
  category_enabled: { MEDICATION: true, APPOINTMENT: true, FAMILY_REMINDER: true, CHECK_IN: false }, alarm_tone: 'CHIME', vibrate: true,
  snooze_minutes: 10, repeat_count: 2, repeat_interval_minutes: 5, escalate_to_family: true, quiet_hours_enabled: false, quiet_start: '22:00', quiet_end: '07:00',
};
const planItem = {
  key: 'MEDICATION:med-1:x', category: 'MEDICATION', due_at: new Date(Date.now() + 3600_000).toISOString(), title: 'Time for Metformin 500mg',
  body: "Maa, it's time for your night medicine — Metformin 500mg. Please take it!", already_done: false,
  speech: { mode: 'RECORDED', profile_id: 'p1', profile_name: 'Anika (daughter)', phrase_clip_id: 'c1', device_speech_text: 'Metformin 500mg', full_text: 'Maa, time', render_available: false, fallback_reason: null },
  completion: { type: 'MEDICATION_DOSE', medication_id: 'med-1', slot_time: '2026-12-07T15:30:00Z' },
};

beforeEach(() => {
  resetFetch();
  online();
});

test('app opens on the sign-in screen and requests an OTP', async () => {
  route('POST', /auth\/login/, [200, { message: 'sent', otp: '123456', is_demo: true }]);
  render(<App />);
  await screen.findByText('Get OTP');
  fireEvent.changeText(screen.getByLabelText('Mobile number'), '9999999999');
  fireEvent.press(screen.getByText('Get OTP'));
  await screen.findByText('Enter your code');
  expect(calls.find((c) => c.url.endsWith('/auth/login'))?.body).toEqual({ phone: '+919999999999' });
});

test('parent home shows greeting, check-in and due dose actions', async () => {
  route('GET', /\/pulse$/, [200, { greeting: 'Good evening, Meena ji', story: [], last_check_in: null }]);
  route('GET', /sos\/active/, [200, []]);
  route('GET', /medications\/schedule/, [200, [{ medication_id: 'med-1', medication_name: 'Metformin 500mg', dosage: '1 tablet', time_local: '21:00', scheduled_time: '2026-12-07T15:30:00Z', status: 'DUE' }]]);
  route('GET', /messages/, [200, [{ id: 'm1', sender_id: 'u-child', sender_name: 'Anika Sharma', message_type: 'PRESENCE', content: 'Thinking of you', created_at: new Date().toISOString() }]]);
  route('GET', /appointments/, [200, []]);
  route('POST', /medications\/med-1\/log/, [200, {}]);
  render(withProviders(HomeScreen));
  await screen.findByText('Good evening, Meena ji');
  expect(screen.getByText('How are you feeling today?')).toBeTruthy();
  expect(await screen.findByText('Metformin 500mg')).toBeTruthy();
  expect(screen.getByText(/Thinking of you/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('I took it'));
  await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.includes('/medications/med-1/log'))).toBe(true));
});

test('SOS flow: category → location consent → send → live status → cancel', async () => {
  route('POST', /\/sos$/, [200, { alert_id: 'sos1', message: 'sent' }]);
  let status = 'ACTIVE';
  route('GET', /sos\/sos1$/, () => [200, { id: 'sos1', triggered_by: 'u-parent', status, status_label: status === 'ACTIVE' ? 'Help requested' : 'Cancelled', category: 'FALL', is_drill: false, location_shared: true, created_at: new Date().toISOString(), updates: [] }]);
  route('POST', /sos\/sos1\/cancel/, () => {
    status = 'CANCELLED';
    return [200, {}];
  });
  render(withProviders(SosScreen));
  fireEvent.press(await screen.findByLabelText('I fell'));
  expect(screen.getByLabelText('Share my location')).toBeTruthy();
  fireEvent.press(screen.getByText(/Send SOS now/));
  await screen.findByText('Your SOS is active');
  const sent = calls.find((c) => c.method === 'POST' && /\/sos$/.test(c.url));
  expect(sent?.body).toMatchObject({ category: 'FALL', share_location: true, latitude: 20.29 });
  fireEvent.press(screen.getByText("I'm okay now — cancel SOS"));
  await screen.findByText('SOS cancelled');
});

test('Family Voice settings list voices, change a voice and save', async () => {
  route('GET', /voice\/profiles/, [200, [{ id: 'p1', display_name: 'Anika (daughter)', relationship_label: 'Daughter', address_term: 'Maa', status: 'ACTIVE', is_active: true, phrase_categories: ['MEDICATION'], clips: [{ id: 'c1', kind: 'PHRASE', phrase_key: 'MEDICATION' }] }]]);
  route('GET', /voice\/alarm-settings/, [200, settings]);
  route('GET', /voice\/alarm-plan/, [200, { generated_at: '', valid_until: '', settings, items: [planItem] }]);
  route('GET', /voice\/clips\/c1\/audio/, [200, new Uint8Array([1])]);
  route('PUT', /voice\/alarm-settings/, (_u, init) => [200, JSON.parse(String(init.body))]);
  render(withProviders(FamilyVoiceScreen));
  await screen.findByText('Anika (daughter)');
  expect(await screen.findByText(/reminder rings set on this phone/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Alarm tone: Bell'));
  fireEvent.press(screen.getByText('Save changes'));
  await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ alarm_tone: 'BELL', category_profiles: { MEDICATION: 'p1' } }));
});

test('alarm screen speaks the reminder and “I took it” completes it', async () => {
  await writeJson('voice-plan', { generated_at: '', valid_until: '', settings, items: [planItem] });
  route('POST', /medications\/med-1\/log/, [200, {}]);
  route('POST', /voice\/alarm-events/, [201, {}]);
  render(withProviders(AlarmScreen, { key: planItem.key }));
  await screen.findByText('Time for Metformin 500mg');
  fireEvent.press(screen.getByLabelText('I took it'));
  await screen.findByText('Wonderful. Your family can see it.');
  await waitFor(() => expect(calls.some((c) => c.url.includes('/medications/med-1/log'))).toBe(true));
});

test('SOS: a quick double tap sends only one alert', async () => {
  let posts = 0;
  route('POST', /\/sos$/, async () => {
    posts += 1;
    await new Promise((r) => setTimeout(r, 30));
    return [200, { alert_id: 'sos2', message: 'sent' }];
  });
  route('GET', /sos\/sos2$/, [200, { id: 'sos2', triggered_by: 'u-parent', status: 'ACTIVE', status_label: 'Help requested', category: 'MEDICAL', is_drill: false, location_shared: false, created_at: new Date().toISOString(), updates: [] }]);
  render(withProviders(SosScreen));
  fireEvent.press(await screen.findByLabelText('I feel unwell'));
  const send = screen.getByTestId('sos-send');
  fireEvent.press(send);
  fireEvent.press(send);
  await screen.findByText('Your SOS is active');
  expect(posts).toBe(1);
});

test('Help: who is coming shows the helper with phone and "Work is done" confirms', async () => {
  route('GET', /service-requests$/, [200, []]);
  route('GET', /helpers\/today/, [200, { coming: [{ request_id: 'r1', title: 'Monthly grocery refill', service_type: 'GROCERY', status: 'ASSIGNED', helper_name: 'Sahu Kirana Store', helper_phone: '+919437000555', verified: true, preferred_time: 'This evening', awaiting_confirmation: false }], bills: [{ request_id: 'b1', title: 'Electricity Bill', amount: 1450, payment_requested_at: null }] }]);
  route('POST', /service-requests\/r1\/done/, [200, {}]);
  route('POST', /service-requests\/b1\/request-payment/, [200, {}]);
  render(withProviders(HelpScreen));
  await screen.findByText('Sahu Kirana Store');
  expect(screen.getByText(/\+91 94370 00555/)).toBeTruthy();
  fireEvent.press(screen.getByTestId('done-r1'));
  await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/service-requests/r1/done'))).toBe(true));
  fireEvent.press(screen.getByLabelText('Pay this bill for me'));
  await waitFor(() => expect(calls.some((c) => c.url.endsWith('/service-requests/b1/request-payment'))).toBe(true));
});

test('Health: logs a blood pressure reading', async () => {
  route('GET', /vitals/, [200, []]);
  route('POST', /\/vitals$/, [201, { id: 'v1', kind: 'BLOOD_PRESSURE', label: 'BP 138/86', flag: null, measured_at: new Date().toISOString() }]);
  render(withProviders(HealthScreen));
  fireEvent.changeText(await screen.findByLabelText('Upper'), '138');
  fireEvent.changeText(screen.getByLabelText('Lower'), '86');
  fireEvent.press(screen.getByTestId('vitals-save'));
  await screen.findByText(/BP 138\/86/);
  expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/vitals'))?.body).toMatchObject({ kind: 'BLOOD_PRESSURE', systolic: 138, diastolic: 86 });
});

test('Settings: language switches the UI and is saved; text size scales type', async () => {
  route('GET', /\/location$/, [200, { sharing_enabled: false, status: 'UNKNOWN' }]);
  route('GET', /auth\/me/, [200, { language_preference: 'en' }]);
  route('PATCH', /auth\/me/, [200, {}]);
  render(withProviders(SettingsScreen));
  await screen.findByText('Display & language');
  fireEvent.press(screen.getByText('हिन्दी'));
  await screen.findByText('दिखावट और भाषा');
  await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ language_preference: 'hi' }));
  const before = typeScale.body.fontSize;
  fireEvent.press(screen.getByLabelText('A+'));
  await waitFor(() => expect(typeScale.body.fontSize).toBeGreaterThan(before));
});
