import React, { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View, TouchableOpacity, SafeAreaView, ScrollView, ActivityIndicator, Modal, TextInput, RefreshControl } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Speech from 'expo-speech';
import { api, clearSession, loadSession, Session } from './src/api';
import LoginScreen from './src/LoginScreen';
import { registerPush } from './src/push';
import VoiceRecorder from './src/VoiceRecorder';
import SosButton from './src/SosButton';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';

const Tab = createBottomTabNavigator();

interface Pulse {
  health: string;
  medication: string;
  appointments: string;
  home: string;
}

interface DoseSlot {
  medication_id: string;
  medication_name: string;
  dosage: string;
  time_local: string;
  status: string;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    loadSession()
      .then(setSession)
      .finally(() => setBooting(false));
  }, []);

  if (booting) {
    return (
      <SafeAreaView style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color="#E85D3F" />
      </SafeAreaView>
    );
  }
  if (!session) return <LoginScreen onLoggedIn={setSession} />;
  return (
    <NavigationContainer>
      <FamilyTabs
        session={session}
        onLogout={async () => {
          await clearSession();
          setSession(null);
        }}
      />
    </NavigationContainer>
  );
}

function FamilyTabs({ session, onLogout }: { session: Session; onLogout: () => void }) {
  return (
    <Tab.Navigator screenOptions={{ headerShown: false, tabBarActiveTintColor: '#E85D3F', tabBarLabelStyle: { fontSize: 12 } }}>
      <Tab.Screen name="Home" children={() => <Home session={session} onLogout={onLogout} />} />
      <Tab.Screen name="Medications" children={() => <MedicationHistory session={session} />} />
      <Tab.Screen name="Consultations" children={() => <Consultations session={session} />} />
      <Tab.Screen name="Settings" children={() => <FamilySettings session={session} onLogout={onLogout} />} />
    </Tab.Navigator>
  );
}

function MedicationHistory({ session }: { session: Session }) {
  const [items, setItems] = useState<Array<{ id: string; name: string; dosage: string; stock: number }>>([]);
  useEffect(() => {
    api(`/family/${session.familyId}/medications`, session.token).then(async response => {
      if (response.ok) setItems(await response.json());
    }).catch(() => {});
  }, [session.familyId, session.token]);
  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <Text style={styles.greetingText}>Medication history</Text>
        {items.map(item => <View key={item.id} style={[styles.card, { width: '100%' }]}><Text style={styles.cardTitle}>{item.name}</Text><Text style={styles.cardSubtitle}>{item.dosage} · {item.stock} doses remaining</Text></View>)}
        {items.length === 0 && <Text style={styles.subGreetingText}>No medication history yet.</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}

function Consultations({ session }: { session: Session }) {
  const [items, setItems] = useState<Array<{ id: string; doctor_name: string; specialty?: string; date: string; status: string }>>([]);
  useEffect(() => {
    api(`/family/${session.familyId}/appointments`, session.token).then(async response => {
      if (response.ok) setItems(await response.json());
    }).catch(() => {});
  }, [session.familyId, session.token]);
  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <Text style={styles.greetingText}>Doctor consultations</Text>
        {items.map(item => <View key={item.id} style={[styles.card, { width: '100%' }]}><Text style={styles.cardTitle}>{item.doctor_name}</Text><Text style={styles.cardSubtitle}>{item.specialty || 'Consultation'} · {new Date(item.date).toLocaleDateString()} · {item.status}</Text></View>)}
        {items.length === 0 && <Text style={styles.subGreetingText}>No consultations scheduled.</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}

function FamilySettings({ session, onLogout }: { session: Session; onLogout: () => void }) {
  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <Text style={styles.greetingText}>Family settings</Text>
        <View style={[styles.card, { width: '100%' }]}><Text style={styles.cardTitle}>{session.name}</Text><Text style={styles.cardSubtitle}>{session.role} · {session.familyId || 'No family linked'}</Text></View>
        <TouchableOpacity onPress={onLogout} style={[styles.pillButton, { marginTop: 16 }]} accessibilityRole="button" accessibilityLabel="Sign out"><Text style={styles.pillText}>Sign out</Text></TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

function Home({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const { token, familyId } = session;
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [doses, setDoses] = useState<DoseSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Voice Modal State
  const [isVoiceOpen, setIsVoiceOpen] = useState(false);
  const [chatMessage, setChatMessage] = useState("");
  const [aiResponse, setAiResponse] = useState("");
  const [chatLoading, setChatLoading] = useState(false);

  const load = useCallback(async () => {
    if (!familyId) return;
    try {
      const [p, d] = await Promise.all([
        api(`/family/${familyId}/pulse`, token),
        api(`/family/${familyId}/medications/schedule`, token),
      ]);
      if (p.status === 401) return onLogout();
      if (p.ok) setPulse(await p.json());
      if (d.ok) setDoses(await d.json());
    } catch {
      // Offline: keep showing the last known state.
    }
  }, [familyId, token, onLogout]);

  useEffect(() => {
    load().finally(() => setLoading(false));
    registerPush(token).catch(() => {});
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load, token]);

  const triggerSOS = () => {
    Alert.alert('Send emergency alert?', 'Your family will be notified immediately.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Send SOS',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await api(`/family/${familyId}/sos`, token, {
              method: 'POST',
              body: JSON.stringify({ source: 'MOBILE' }),
            });
            Alert.alert(res.ok ? 'SOS sent' : 'Could not send SOS', res.ok ? 'Your family has been notified.' : 'Please call emergency services directly.');
          } catch {
            Alert.alert('Could not send SOS', 'Please call emergency services directly.');
          }
        },
      },
    ]);
  };

  const logDose = async (medId: string, action: 'TAKEN' | 'SKIPPED') => {
    const res = await api(`/family/${familyId}/medications/${medId}/log`, token, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
    if (res.ok) await load();
    else Alert.alert('Could not update', 'Please try again.');
  };

  const handleSendMessage = async (msg: string) => {
    if (!msg.trim()) return;
    setChatLoading(true);
    try {
      const res = await api(`/family/${familyId}/ai/chat`, token, {
        method: 'POST',
        body: JSON.stringify({ message: msg }),
      });
      if (res.ok) {
        const data = await res.json();
        setAiResponse(data.response);
        Speech.stop();
        Speech.speak(data.response);
        if (data.actions_taken?.length) await load();
      } else {
        setAiResponse("Sorry, I could not connect right now.");
      }
    } catch {
      setAiResponse("Sorry, I could not connect right now.");
    }
    setChatMessage("");
    setChatLoading(false);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  if (!familyId) {
    return (
      <SafeAreaView style={[styles.container, { justifyContent: 'center', padding: 32 }]}>
        <Text style={styles.greetingText}>No family linked</Text>
        <Text style={styles.subGreetingText}>Ask a family member to add you from the DOR web app, then sign in again.</Text>
        <TouchableOpacity style={[styles.pillButton, { marginTop: 24, alignSelf: 'flex-start' }]} onPress={onLogout}>
          <Text style={styles.pillText}>Sign out</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  if (loading) {
    return (
      <SafeAreaView style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color="#E85D3F" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="dark" />
      
      {/* Voice Companion Modal */}
      <Modal visible={isVoiceOpen} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={{flex: 1, backgroundColor: '#FAFAF9', padding: 24}}>
          <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 40, marginTop: 20}}>
            <Text style={{fontSize: 24, fontWeight: '700', color: '#2D2D2D'}}>Talk to DOR</Text>
            <TouchableOpacity onPress={() => setIsVoiceOpen(false)} style={{padding: 8}}>
              <Text style={{fontSize: 18, color: '#8C857B'}}>Close</Text>
            </TouchableOpacity>
          </View>
          
          <View style={{flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20}}>
            <VoiceRecorder familyId={familyId} token={token} onTranscript={handleSendMessage} />

            {chatLoading ? (
              <ActivityIndicator size="large" color="#E85D3F" style={{marginBottom: 20}} />
            ) : aiResponse ? (
              <View style={{backgroundColor: 'white', padding: 24, borderRadius: 20, shadowColor: '#000', shadowOffset: {width: 0, height: 4}, shadowOpacity: 0.05, shadowRadius: 12}}>
                <Text style={{fontSize: 20, color: '#2D2D2D', textAlign: 'center', lineHeight: 28}}>{aiResponse}</Text>
              </View>
            ) : (
              <Text style={{fontSize: 22, color: '#8C857B', textAlign: 'center'}}>I'm listening, Maa. How can I help?</Text>
            )}
          </View>

          <View style={{paddingBottom: 40}}>
            <Text style={{fontSize: 14, color: '#8C857B', marginBottom: 12, textAlign: 'center'}}>Type or tap a quick action</Text>
            <TextInput
              style={{backgroundColor: 'white', borderRadius: 16, borderWidth: 1, borderColor: '#E6E2D6', padding: 16, fontSize: 18, marginBottom: 16}}
              placeholder="Ask DOR anything"
              value={chatMessage}
              onChangeText={setChatMessage}
              onSubmitEditing={() => handleSendMessage(chatMessage)}
              returnKeyType="send"
              accessibilityLabel="Message to DOR"
            />
            <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center'}}>
              <TouchableOpacity 
                style={styles.pillButton}
                onPress={() => handleSendMessage("I took my medicine")}
              >
                <Text style={styles.pillText}>"I took my medicine"</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={styles.pillButton}
                onPress={() => handleSendMessage("When is my doctor appointment?")}
              >
                <Text style={styles.pillText}>"When is my doctor?"</Text>
              </TouchableOpacity>
            </View>
          </View>
        </SafeAreaView>
      </Modal>

      <ScrollView contentContainerStyle={styles.scrollContent} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
        
        {/* Header Greeting */}
        <View style={styles.header}>
          <Text style={styles.greetingText}>Hello, {session.name} ❤️</Text>
          <Text style={styles.subGreetingText}>{pulse?.health || "You're doing well today."}</Text>
        </View>

        {/* Dashboard Cards */}
        <View style={styles.cardsContainer}>
          
          {/* Medicines Card */}
          <TouchableOpacity style={[styles.card, styles.cardMedicines]} activeOpacity={0.8}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardIcon}>💊</Text>
              <Text style={styles.cardTitle}>Medicines</Text>
            </View>
            <Text style={styles.cardSubtitle}>{pulse?.medication || '—'}</Text>
          </TouchableOpacity>

          {/* Appointment Card */}
          <TouchableOpacity style={[styles.card, styles.cardAppointment]} activeOpacity={0.8}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardIcon}>🩺</Text>
              <Text style={styles.cardTitle}>Appointment</Text>
            </View>
            <Text style={styles.cardSubtitle}>{pulse?.appointments || '—'}</Text>
          </TouchableOpacity>

          {/* Home Card */}
          <TouchableOpacity style={[styles.card, styles.cardHome]} activeOpacity={0.8}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardIcon}>🏠</Text>
              <Text style={styles.cardTitle}>Home</Text>
            </View>
            <Text style={styles.cardSubtitle}>{pulse?.home || '—'}</Text>
          </TouchableOpacity>

          {/* Family Card */}
          <TouchableOpacity style={[styles.card, styles.cardFamily]} activeOpacity={0.8}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardIcon}>❤️</Text>
              <Text style={styles.cardTitle}>Family</Text>
            </View>
            <Text style={styles.cardSubtitle}>Stay connected</Text>
          </TouchableOpacity>
        </View>

        {/* Today's doses */}
        {doses.length > 0 && (
          <View style={{marginTop: 8}}>
            <Text style={[styles.cardTitle, {marginBottom: 12}]}>Today&apos;s medicines</Text>
            {doses.map(d => (
              <View key={`${d.medication_id}-${d.time_local}`} style={[styles.card, {width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}]}>
                <View style={{flexShrink: 1}}>
                  <Text style={styles.cardTitle}>{d.medication_name}</Text>
                  <Text style={styles.cardSubtitle}>{d.dosage} · {d.time_local} · {d.status}</Text>
                </View>
                {d.status !== 'TAKEN' && d.status !== 'SKIPPED' && (
                  <TouchableOpacity style={styles.pillButton} onPress={() => logDose(d.medication_id, 'TAKEN')} accessibilityRole="button" accessibilityLabel={`Mark ${d.medication_name} as taken`}>
                    <Text style={styles.pillText}>Taken</Text>
                  </TouchableOpacity>
                )}
              </View>
            ))}
          </View>
        )}

        <TouchableOpacity onPress={onLogout} style={{alignSelf: 'center', padding: 12}}>
          <Text style={{color: '#8C857B', fontSize: 16}}>Sign out</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Floating Action Buttons */}
      <View style={styles.fabContainer}>
        {/* Voice Companion Button */}
        <TouchableOpacity style={styles.voiceButton} activeOpacity={0.9} onPress={() => { setAiResponse(""); setIsVoiceOpen(true); }}>
          <Text style={styles.voiceIcon}>🎙</Text>
          <Text style={styles.voiceText}>TALK TO DOR</Text>
        </TouchableOpacity>

        {/* Emergency SOS Button */}
        <SosButton onTriggered={triggerSOS} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FDFBF7', // Warm neutral background
  },
  scrollContent: {
    padding: 24,
    paddingBottom: 200, // Space for FABs
  },
  header: {
    marginTop: 40,
    marginBottom: 40,
  },
  greetingText: {
    fontSize: 32,
    fontWeight: '700',
    color: '#2D2D2D',
    marginBottom: 8,
  },
  subGreetingText: {
    fontSize: 20,
    fontWeight: '500',
    color: '#059669', // Reassuring green
  },
  cardsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  card: {
    width: '47%',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 20,
    marginBottom: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 12,
    elevation: 2,
    borderWidth: 1,
    borderColor: '#F2EFEA',
  },
  cardHeader: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  cardIcon: {
    fontSize: 32,
    marginBottom: 8,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#2D2D2D',
  },
  cardSubtitle: {
    fontSize: 16,
    fontWeight: '500',
    color: '#8C857B',
  },
  
  // Subtle tint backgrounds for different card types
  cardMedicines: { backgroundColor: '#FFFFFF' },
  cardAppointment: { backgroundColor: '#FFFFFF' },
  cardHome: { backgroundColor: '#FFFFFF' },
  cardFamily: { backgroundColor: '#FFFFFF' },

  fabContainer: {
    position: 'absolute',
    bottom: 40,
    left: 24,
    right: 24,
    gap: 16,
  },
  voiceButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E85D3F', // Brand warm orange
    paddingVertical: 20,
    borderRadius: 100,
    shadowColor: '#E85D3F',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 16,
    elevation: 8,
  },
  voiceIcon: {
    fontSize: 24,
    marginRight: 12,
    color: '#FFFFFF',
  },
  voiceText: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 1,
  },
  sosButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#EF4444', // Red for emergency
    paddingVertical: 20,
    borderRadius: 100,
  },
  sosIcon: {
    fontSize: 24,
    marginRight: 12,
  },
  sosText: {
    fontSize: 20,
    fontWeight: '700',
    color: '#EF4444',
    letterSpacing: 1,
  },
  pillButton: {
    backgroundColor: 'white',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#E6E2D6',
  },
  pillText: {
    fontSize: 16,
    color: '#2D2D2D',
    fontWeight: '500',
  }
});
