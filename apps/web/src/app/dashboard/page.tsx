"use client";

import React, { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, type SessionUser } from '@/lib/api';
import { 
  Heart, 
  Pill, 
  CalendarCheck, 
  Home as HomeIcon,
  Phone, 
  MessageCircle, 
  AlertCircle, 
  CheckCircle2,
  AlertTriangle,
  Clock,
  Plus,
  Send,
  X,
  Copy,
  Check,
  LogOut,
  Calendar,
  Sparkles,
  PhoneCall,
  Activity,
  ChevronRight,
  ShieldAlert,
  MapPin,
  Settings2
} from 'lucide-react';

interface Pulse {
  health: string;
  medication: string;
  medication_detail: string;
  appointments: string;
  appointment_detail: string;
  home: string;
  active_alerts: number;
  needs_attention?: {
    title: string;
    description: string;
    type?: string;
  };
}

interface TimelineEvent {
  id: string;
  family_id: string;
  event_type: string;
  title: string;
  description: string;
  severity: string;
  timestamp: string;
}

interface Medication {
  id: string;
  name: string;
  dosage: string;
  schedule: string;
  stock: number;
  is_active: boolean;
}

interface Appointment {
  id: string;
  doctor_name: string;
  specialty?: string;
  date: string;
  location?: string;
  status: string;
  notes?: string;
}

interface SOSAlert {
  id: string;
  family_id: string;
  triggered_by: string;
  status: string;
  created_at: string;
  resolution_notes?: string;
}

interface LocationSnapshot {
  parent_name: string;
  latitude?: number | null;
  longitude?: number | null;
  last_updated?: string | null;
  status: 'HOME' | 'AWAY' | 'UNKNOWN';
  is_stale: boolean;
  distance_from_home_m?: number | null;
  geofence: { configured: boolean; radius_meters: number };
}

export default function Dashboard() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);
  const [activeSOS, setActiveSOS] = useState<SOSAlert[]>([]);
  const [medications, setMedications] = useState<Medication[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [location, setLocation] = useState<LocationSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [highContrast, setHighContrast] = useState(false);
  const [fontScale, setFontScale] = useState(1);
  const [showAccessibility, setShowAccessibility] = useState(false);

  // Modals & Drawers state
  const [activeTab, setActiveTab] = useState<'overview' | 'medications' | 'appointments'>('overview');
  const [timelineFilter, setTimelineFilter] = useState<string>('ALL');
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [isCallModalOpen, setIsCallModalOpen] = useState(false);
  const [isAddMedModalOpen, setIsAddMedModalOpen] = useState(false);
  const [isAddApptModalOpen, setIsAddApptModalOpen] = useState(false);
  const [isResolveSosModalOpen, setIsResolveSosModalOpen] = useState(false);
  const [selectedSosId, setSelectedSosId] = useState<string | null>(null);
  const [sosResolutionText, setSosResolutionText] = useState('');
  
  // AI Companion state
  const [aiMessage, setAiMessage] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiConversation, setAiConversation] = useState<Array<{ sender: 'user' | 'ai'; text: string; action?: string }>>([
    { 
      sender: 'ai', 
      text: 'Namaste! Main DOR hoon, aapka family companion. Aap Maa ki davaai, doctor appointments, ya swasthya ke baare mein kuch bhi pooch sakte hain.' 
    }
  ]);

  // Form states
  const [newMed, setNewMed] = useState({ name: '', dosage: '', schedule: '', stock: 30 });
  const [newAppt, setNewAppt] = useState({ doctor_name: '', specialty: '', date: '', location: '', notes: '' });
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const showFeedback = (msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => setFeedbackMsg(null), 3000);
  };

  const familyId = user?.family_id || 'default';

  const loadData = useCallback(async (fid: string) => {
    try {
      const [pulseRes, timelineRes, sosRes, medsRes, apptsRes, locationRes] = await Promise.all([
        apiFetch(`/family/${fid}/pulse`),
        apiFetch(`/family/${fid}/timeline`),
        apiFetch(`/family/${fid}/sos/active`),
        apiFetch(`/family/${fid}/medications`),
        apiFetch(`/family/${fid}/appointments`),
        apiFetch(`/family/${fid}/location`)
      ]);

      if (pulseRes.ok) setPulse(await pulseRes.json());
      if (timelineRes.ok) setTimeline(await timelineRes.json());
      if (sosRes.ok) setActiveSOS(await sosRes.json());
      if (medsRes.ok) setMedications(await medsRes.json());
      if (apptsRes.ok) setAppointments(await apptsRes.json());
      if (locationRes.ok) setLocation(await locationRes.json());
    } catch (err) {
      console.error("Error loading dashboard data", err);
    }
  }, []);

  useEffect(() => {
    const userData = localStorage.getItem('user');
    if (!userData) {
      router.push('/');
      return;
    }
    const parsedUser = JSON.parse(userData);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUser(parsedUser);
    setHighContrast(localStorage.getItem('dor-high-contrast') === 'true');
    setFontScale(Number(localStorage.getItem('dor-font-scale') || '1'));

    const fid = parsedUser.family_id || 'default';
    loadData(fid).then(() => setLoading(false));

    // Polling for real-time SOS & updates every 4 seconds
    const interval = setInterval(() => {
      apiFetch(`/family/${fid}/sos/active`)
        .then(res => res.ok ? res.json() : [])
        .then(data => {
          setActiveSOS(data);
          // If SOS changed, refresh pulse too
          apiFetch(`/family/${fid}/pulse`)
            .then(r => r.ok ? r.json() : null)
            .then(p => p && setPulse(p));
        })
        .catch(() => {});
    }, 4000);

    return () => clearInterval(interval);
  }, [router, loadData]);

  useEffect(() => {
    document.documentElement.dataset.contrast = highContrast ? 'high' : 'normal';
    document.documentElement.style.setProperty('--dor-font-scale', String(fontScale));
    localStorage.setItem('dor-high-contrast', String(highContrast));
    localStorage.setItem('dor-font-scale', String(fontScale));
  }, [highContrast, fontScale]);

  // ─── Actions ───────────────────────────────────────────────────

  const handleLogMedication = async (medId: string, action: 'TAKEN' | 'MISSED' | 'SKIPPED') => {
    try {
      const res = await apiFetch(`/family/${familyId}/medications/${medId}/log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
      });
      if (res.ok) {
        showFeedback(`Dose recorded as ${action}!`);
        await loadData(familyId);
      }
    } catch (e) {
      showFeedback("Failed to update medication");
    }
  };

  const handleAddMedication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMed.name || !newMed.dosage || !newMed.schedule) return;
    try {
      const res = await apiFetch(`/family/${familyId}/medications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newMed)
      });
      if (res.ok) {
        setIsAddMedModalOpen(false);
        setNewMed({ name: '', dosage: '', schedule: '', stock: 30 });
        showFeedback("New prescription added!");
        await loadData(familyId);
      }
    } catch (e) {
      showFeedback("Failed to add medication");
    }
  };

  const handleUpdateApptStatus = async (apptId: string, newStatus: string) => {
    try {
      const res = await apiFetch(`/family/${familyId}/appointments/${apptId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus })
      });
      if (res.ok) {
        showFeedback(`Appointment marked as ${newStatus}`);
        await loadData(familyId);
      }
    } catch (e) {
      showFeedback("Failed to update status");
    }
  };

  const handleAddAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAppt.doctor_name || !newAppt.date) return;
    try {
      const res = await apiFetch(`/family/${familyId}/appointments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newAppt)
      });
      if (res.ok) {
        setIsAddApptModalOpen(false);
        setNewAppt({ doctor_name: '', specialty: '', date: '', location: '', notes: '' });
        showFeedback("Doctor appointment booked!");
        await loadData(familyId);
      }
    } catch (e) {
      showFeedback("Failed to add appointment");
    }
  };

  const handleAcknowledgeSos = async (alertId: string) => {
    try {
      const res = await apiFetch(`/family/${familyId}/sos/${alertId}/acknowledge`, {
        method: 'POST'
      });
      if (res.ok) {
        showFeedback("Emergency alert acknowledged!");
        await loadData(familyId);
      }
    } catch (e) {
      showFeedback("Failed to acknowledge");
    }
  };

  const handleResolveSos = async () => {
    if (!selectedSosId) return;
    try {
      const res = await apiFetch(`/family/${familyId}/sos/${selectedSosId}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolution_notes: sosResolutionText || "Resolved by family member." })
      });
      if (res.ok) {
        setIsResolveSosModalOpen(false);
        setSelectedSosId(null);
        setSosResolutionText('');
        showFeedback("Emergency alert marked as resolved!");
        await loadData(familyId);
      }
    } catch (e) {
      showFeedback("Failed to resolve SOS");
    }
  };

  const handleTriggerSimulatedSos = async () => {
    const confirmTrigger = window.confirm("Trigger an emergency SOS alert for the family?");
    if (!confirmTrigger) return;
    try {
      const res = await apiFetch(`/family/${familyId}/sos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: "Emergency SOS triggered from DOR Dashboard." })
      });
      if (res.ok) {
        showFeedback("🚨 SOS broadcasted to family members!");
        await loadData(familyId);
      }
    } catch (e) {
      showFeedback("Failed to trigger SOS");
    }
  };

  const handleSendAiMessage = async (customPrompt?: string) => {
    const textToSend = customPrompt || aiMessage.trim();
    if (!textToSend || aiLoading) return;

    setAiConversation(prev => [...prev, { sender: 'user', text: textToSend }]);
    setAiMessage('');
    setAiLoading(true);

    try {
      const res = await apiFetch(`/family/${familyId}/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: textToSend })
      });
      if (res.ok) {
        const data = await res.json();
        setAiConversation(prev => [
          ...prev, 
          { 
            sender: 'ai', 
            text: data.response, 
            action: data.actions_taken?.join(', ') 
          }
        ]);
        // Refresh dashboard in case AI logged medication or triggered SOS
        if (data.actions_taken && data.actions_taken.length > 0) {
          await loadData(familyId);
        }
      }
    } catch (e) {
      setAiConversation(prev => [
        ...prev, 
        { sender: 'ai', text: "Kshama karein, main abhi connect nahi ho pa raha hoon. Kripya thodi der baad prayas karein." }
      ]);
    }
    setAiLoading(false);
  };

  const handleLogCallCheckin = async () => {
    try {
      const res = await apiFetch(`/family/${familyId}/timeline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event_type: 'CHECK_IN',
          title: 'Phone Call with Mom',
          description: 'Spoke with Mom. She sounded happy and refreshed.',
          severity: 'INFO'
        })
      });
      if (res.ok) {
        setIsCallModalOpen(false);
        showFeedback("Phone check-in logged to family timeline!");
        await loadData(familyId);
      }
    } catch (e) {
      showFeedback("Failed to log check-in");
    }
  };

  const handleResolveNeedsAttention = async () => {
    try {
      const res = await apiFetch(`/family/${familyId}/timeline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event_type: 'CHECK_IN',
          title: `Resolved: ${pulse?.needs_attention?.title || 'Task'}`,
          description: 'Actioned and completed by family member.',
          severity: 'INFO'
        })
      });
      if (res.ok) {
        showFeedback("Task resolved and logged!");
        await loadData(familyId);
      }
    } catch (e) {
      showFeedback("Failed to resolve task");
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('user');
    localStorage.removeItem('token');
    router.push('/');
  };

  const filteredTimeline = timeline.filter(event => {
    if (timelineFilter === 'ALL') return true;
    return event.event_type === timelineFilter;
  });

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FDFBF7] flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 border-4 border-[#E85D3F] border-t-transparent rounded-full animate-spin"></div>
        <p className="text-sm font-semibold text-[#8C857B]">Loading DOR Family Dashboard...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FDFBF7] font-sans text-[#2D2D2D] pb-32">
      
      {/* Toast Notification */}
      {feedbackMsg && (
        <div className="fixed top-4 right-4 z-50 bg-[#2D2D2D] text-white px-5 py-3 rounded-2xl shadow-xl text-sm font-medium flex items-center gap-2 animate-in fade-in slide-in-from-top-4 duration-200">
          <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
          {feedbackMsg}
        </div>
      )}

      {/* 🚨 Active Emergency SOS Banner */}
      {activeSOS.length > 0 && (
        <div className="bg-[#DC2626] text-white px-6 py-4 shadow-xl z-30 sticky top-0 animate-pulse border-b-2 border-red-700">
          <div className="max-w-4xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-center sm:text-left">
              <span className="text-3xl animate-bounce">🚨</span>
              <div>
                <p className="font-extrabold text-lg tracking-wide uppercase">EMERGENCY SOS ALERT ACTIVE</p>
                <p className="text-sm text-red-100">
                  Mom or family member triggered emergency assistance. Status: <strong>{activeSOS[0].status}</strong>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {activeSOS[0].status === 'ACTIVE' && (
                <button 
                  onClick={() => handleAcknowledgeSos(activeSOS[0].id)}
                  className="bg-white text-[#DC2626] hover:bg-red-50 font-bold rounded-xl px-4 py-2 text-sm shadow-sm transition-all"
                >
                  Acknowledge
                </button>
              )}
              <button 
                onClick={() => {
                  setSelectedSosId(activeSOS[0].id);
                  setIsResolveSosModalOpen(true);
                }}
                className="bg-red-900/80 hover:bg-red-900 text-white font-semibold rounded-xl px-4 py-2 text-sm border border-red-400 transition-all"
              >
                Resolve Emergency
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Navigation Bar */}
      <header className="bg-white px-6 py-5 border-b border-[#F2EFEA] sticky top-0 z-20 shadow-[0_2px_15px_rgb(0,0,0,0.03)]">
        <div className="max-w-4xl mx-auto flex justify-between items-center">
          
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowAccessibility(value => !value)}
              className="min-w-12 min-h-12 p-3 rounded-xl text-[#555] hover:bg-[#FAFAF9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E85D3F]"
              aria-label="Open accessibility settings"
              aria-expanded={showAccessibility}
              title="Accessibility settings"
            >
              <Settings2 className="w-5 h-5" />
            </button>
            {showAccessibility && (
              <div role="dialog" aria-label="Accessibility settings" className="absolute right-6 top-20 z-40 w-64 rounded-2xl border border-[#E6E2D6] bg-white p-4 shadow-xl">
                <label className="flex min-h-12 items-center justify-between gap-3 text-sm font-semibold">
                  High contrast
                  <input type="checkbox" checked={highContrast} onChange={event => setHighContrast(event.target.checked)} aria-label="High contrast" />
                </label>
                <label className="mt-3 block text-sm font-semibold" htmlFor="font-scale">Text size</label>
                <input id="font-scale" className="mt-2 w-full" type="range" min="0.9" max="1.2" step="0.05" value={fontScale} onChange={event => setFontScale(Number(event.target.value))} aria-valuetext={`${Math.round(fontScale * 100)} percent`} />
              </div>
            )}
            <div className="w-10 h-10 rounded-2xl bg-[#FFF5F2] flex items-center justify-center border border-[#FDEEE9]">
              <Heart className="w-5 h-5 text-[#E85D3F] fill-[#E85D3F]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-extrabold tracking-tight text-[#1A1A1A]">SHARMA FAMILY</h1>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#ECFDF5] text-[#059669] border border-[#D1FAE5]">
                  {pulse?.health || "Connected"}
                </span>
              </div>
              <p className="text-[#8C857B] text-xs font-medium">Bhubaneswar, Odisha • 28°C Sunny</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Invite Code Pill */}
            <button
              onClick={() => {
                navigator.clipboard.writeText("DOR-1234");
                setCopiedInvite(true);
                setTimeout(() => setCopiedInvite(false), 2000);
              }}
              className="hidden md:flex items-center gap-1.5 px-3.5 py-2 min-h-12 rounded-xl bg-[#FAFAF9] hover:bg-[#F2EFEA] border border-[#E6E2D6] text-xs font-mono font-semibold text-[#555] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E85D3F]"
              title="Copy family invite code"
              aria-label="Copy family invite code DOR-1234"
            >
              <span>Code: DOR-1234</span>
              {copiedInvite ? <Check className="w-3.5 h-3.5 text-[#059669]" /> : <Copy className="w-3.5 h-3.5" />}
            </button>

            {/* User Profile Pill */}
            <div className="flex items-center gap-2 pl-2 border-l border-[#F2EFEA]">
              <div className="w-9 h-9 rounded-full bg-[#FAFAF9] border border-[#E6E2D6] flex items-center justify-center font-bold text-xs text-[#E85D3F]">
                {user?.role === 'PARENT' ? 'MS' : 'AS'}
              </div>
              <div className="hidden sm:block text-left">
                <p className="text-xs font-bold text-[#1A1A1A] leading-tight">{user?.name || 'Anika Sharma'}</p>
                <p className="text-[10px] text-[#8C857B] font-medium uppercase">{user?.role || 'CHILD'}</p>
              </div>
            </div>

            {/* Logout button */}
            <button 
              onClick={handleLogout}
              className="min-w-12 min-h-12 flex items-center justify-center rounded-xl text-[#8C857B] hover:text-[#DC2626] hover:bg-red-50 border border-transparent hover:border-red-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
              title="Sign out"
              aria-label="Sign out of DOR"
            >
              <LogOut className="w-4 h-4" />
            </button>

          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-4xl mx-auto px-6 py-8 space-y-8">

        {/* View Tabs */}
        <div role="tablist" aria-label="Dashboard views" className="flex items-center gap-2 border-b border-[#F2EFEA] pb-3">
          <button 
            role="tab"
            aria-selected={activeTab === 'overview'}
            onClick={() => setActiveTab('overview')}
            className={`min-h-12 px-4 py-2.5 rounded-xl font-semibold text-sm transition-all focus-visible:outline-2 focus-visible:outline-[#E85D3F] ${
              activeTab === 'overview'
                ? 'bg-[#2D2D2D] text-white shadow-sm'
                : 'text-[#8C857B] hover:text-[#2D2D2D] hover:bg-[#FAFAF9]'
            }`}
          >
            Family Pulse
          </button>
          <button 
            role="tab"
            aria-selected={activeTab === 'medications'}
            onClick={() => setActiveTab('medications')}
            className={`min-h-12 px-4 py-2.5 rounded-xl font-semibold text-sm transition-all flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-[#E85D3F] ${
              activeTab === 'medications'
                ? 'bg-[#2D2D2D] text-white shadow-sm'
                : 'text-[#8C857B] hover:text-[#2D2D2D] hover:bg-[#FAFAF9]'
            }`}
          >
            <Pill className="w-4 h-4" />
            Medications ({medications.length})
          </button>
          <button 
            role="tab"
            aria-selected={activeTab === 'appointments'}
            onClick={() => setActiveTab('appointments')}
            className={`min-h-12 px-4 py-2.5 rounded-xl font-semibold text-sm transition-all flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-[#E85D3F] ${
              activeTab === 'appointments'
                ? 'bg-[#2D2D2D] text-white shadow-sm'
                : 'text-[#8C857B] hover:text-[#2D2D2D] hover:bg-[#FAFAF9]'
            }`}
          >
            <Calendar className="w-4 h-4" />
            Appointments ({appointments.length})
          </button>
        </div>

        {/* ─── TAB 1: OVERVIEW & FAMILY PULSE ────────────────────── */}
        {activeTab === 'overview' && (
          <>
            {/* Quick Demo Simulator Actions */}
            <div className="bg-gradient-to-r from-[#FFF5F2] to-[#FFFDF9] border border-[#FDEEE9] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-5 h-5 text-[#E85D3F]" />
                <div>
                  <p className="text-xs font-bold text-[#E85D3F] uppercase tracking-wider">Interactive Family Actions</p>
                  <p className="text-xs text-[#8C857B]">Test workflows with live database updates</p>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => setIsAiModalOpen(true)}
                  className="min-h-12 px-4 py-2.5 rounded-xl bg-white border border-[#E6E2D6] hover:border-[#E85D3F] text-xs font-semibold text-[#2D2D2D] flex items-center gap-2 shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-[#E85D3F]"
                  aria-label="Open Voice AI Companion dialog"
                >
                  <MessageCircle className="w-4 h-4 text-[#E85D3F]" />
                  Voice AI Companion
                </button>
                <button
                  onClick={() => setIsCallModalOpen(true)}
                  className="min-h-12 px-4 py-2.5 rounded-xl bg-white border border-[#E6E2D6] hover:border-[#E85D3F] text-xs font-semibold text-[#2D2D2D] flex items-center gap-2 shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-[#059669]"
                  aria-label="Open Call Mom dialog"
                >
                  <Phone className="w-4 h-4 text-[#059669]" />
                  Call Mom
                </button>
                <button
                  onClick={handleTriggerSimulatedSos}
                  className="min-h-12 px-4 py-2.5 rounded-xl bg-[#FEE2E2] hover:bg-red-200 border border-red-300 text-xs font-bold text-[#DC2626] flex items-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-red-600"
                  aria-label="Simulate emergency SOS alert"
                >
                  <ShieldAlert className="w-4 h-4" />
                  Simulate SOS
                </button>
              </div>
            </div>

            {/* Pulse Metrics Grid */}
            <section>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-bold text-[#1A1A1A] flex items-center gap-2">
                  <Activity className="w-5 h-5 text-[#E85D3F]" />
                  Today&apos;s Family Pulse
                </h2>
                <span className="text-xs font-medium text-[#8C857B]">Live sync active</span>
              </div>
              
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                
                {/* Health Card */}
                <div className="bg-white p-5 rounded-2xl border border-[#F2EFEA] flex flex-col justify-between shadow-[0_4px_20px_rgb(0,0,0,0.02)] transition-all hover:border-[#E6E2D6]">
                  <div className="w-10 h-10 rounded-2xl bg-[#ECFDF5] flex items-center justify-center mb-3">
                    <Heart className="w-5 h-5 text-[#059669]" />
                  </div>
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wider text-[#8C857B]">Health</span>
                    <p className="text-lg font-extrabold text-[#1A1A1A] mt-0.5">{pulse?.health || "Stable"}</p>
                    <p className="text-[11px] text-[#059669] font-medium mt-1">Normal vitals</p>
                  </div>
                </div>

                {/* Medication Card - Interactive */}
                <div 
                  onClick={() => setActiveTab('medications')}
                  className="bg-white p-5 rounded-2xl border border-[#F2EFEA] flex flex-col justify-between shadow-[0_4px_20px_rgb(0,0,0,0.02)] cursor-pointer hover:border-[#E85D3F]/50 transition-all group"
                >
                  <div className="flex justify-between items-start mb-3">
                    <div className="w-10 h-10 rounded-2xl bg-[#EFF6FF] flex items-center justify-center">
                      <Pill className="w-5 h-5 text-[#2563EB]" />
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#8C857B] group-hover:translate-x-0.5 transition-transform" />
                  </div>
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wider text-[#8C857B]">Medication</span>
                    <p className="text-lg font-extrabold text-[#1A1A1A] mt-0.5">{pulse?.medication || "On Track"}</p>
                    <p className="text-[11px] text-[#2563EB] font-medium mt-1 truncate" title={pulse?.medication_detail}>
                      {pulse?.medication_detail || "Active schedule"}
                    </p>
                  </div>
                </div>

                {/* Appointments Card - Interactive */}
                <div 
                  onClick={() => setActiveTab('appointments')}
                  className="bg-white p-5 rounded-2xl border border-[#F2EFEA] flex flex-col justify-between shadow-[0_4px_20px_rgb(0,0,0,0.02)] cursor-pointer hover:border-[#E85D3F]/50 transition-all group"
                >
                  <div className="flex justify-between items-start mb-3">
                    <div className="w-10 h-10 rounded-2xl bg-[#FEF3C7] flex items-center justify-center">
                      <CalendarCheck className="w-5 h-5 text-[#D97706]" />
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#8C857B] group-hover:translate-x-0.5 transition-transform" />
                  </div>
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wider text-[#8C857B]">Appointments</span>
                    <p className="text-lg font-extrabold text-[#1A1A1A] mt-0.5">{pulse?.appointments || "Tomorrow"}</p>
                    <p className="text-[11px] text-[#D97706] font-medium mt-1 truncate" title={pulse?.appointment_detail}>
                      {pulse?.appointment_detail || "Upcoming review"}
                    </p>
                  </div>
                </div>

                {/* Home Status Card */}
                <div className="bg-white p-5 rounded-2xl border border-[#F2EFEA] flex flex-col justify-between shadow-[0_4px_20px_rgb(0,0,0,0.02)] transition-all hover:border-[#E6E2D6]">
                  <div className="w-10 h-10 rounded-2xl bg-[#F3E8FF] flex items-center justify-center mb-3">
                    <HomeIcon className="w-5 h-5 text-[#9333EA]" />
                  </div>
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wider text-[#8C857B]">Home</span>
                    <p className="text-lg font-extrabold text-[#1A1A1A] mt-0.5">{pulse?.home || "Normal"}</p>
                    <p className="text-[11px] text-[#9333EA] font-medium mt-1">Smart monitors active</p>
                  </div>
                </div>
                
              </div>
            </section>

            <section aria-labelledby="location-heading" className="grid gap-4 md:grid-cols-[1fr_1.4fr]">
              <div className="bg-white p-5 rounded-2xl border border-[#F2EFEA] shadow-[0_4px_20px_rgb(0,0,0,0.02)]">
                <div className="flex items-start justify-between">
                  <div className="w-10 h-10 rounded-2xl bg-[#EFF6FF] flex items-center justify-center">
                    <MapPin className="w-5 h-5 text-[#2563EB]" />
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${location?.status === 'HOME' ? 'bg-[#ECFDF5] text-[#059669]' : location?.status === 'AWAY' ? 'bg-[#FFF7ED] text-[#C2410C]' : 'bg-[#F5F5F4] text-[#78716C]'}`}>
                    {location?.status || 'UNKNOWN'}
                  </span>
                </div>
                <h2 id="location-heading" className="mt-4 text-sm font-bold text-[#1A1A1A]">Parent location</h2>
                <p className="mt-1 text-xs text-[#666]">{location?.is_stale ? 'Last update is stale' : location?.last_updated ? `Updated ${new Date(location.last_updated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'No location update yet'}</p>
                {location?.distance_from_home_m != null && <p className="mt-2 text-xs font-semibold text-[#2563EB]">{Math.round(location.distance_from_home_m)}m from home</p>}
              </div>
              <div className="overflow-hidden rounded-2xl border border-[#F2EFEA] bg-[#EAF3F5] min-h-40">
                {location?.latitude != null && location.longitude != null ? (
                  <iframe title="Parent location map" className="h-full min-h-40 w-full border-0" loading="lazy" src={`https://www.openstreetmap.org/export/embed.html?bbox=${location.longitude - 0.01}%2C${location.latitude - 0.01}%2C${location.longitude + 0.01}%2C${location.latitude + 0.01}&layer=mapnik&marker=${location.latitude}%2C${location.longitude}`} />
                ) : <div className="flex min-h-40 items-center justify-center px-6 text-center text-sm text-[#666]">Location sharing is not configured yet.</div>}
              </div>
            </section>

            {/* Needs Attention Card */}
            {pulse?.needs_attention && (
              <section>
                <div className="bg-[#FFFBEB] border border-[#FEF3C7] rounded-3xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm">
                  <div className="flex items-start gap-3.5">
                    <div className="w-10 h-10 rounded-2xl bg-[#FEF3C7] flex items-center justify-center shrink-0 mt-0.5">
                      <AlertCircle className="w-5 h-5 text-[#D97706]" />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#B45309]">Needs Attention</span>
                      <h3 className="font-bold text-[#92400E] text-base">{pulse.needs_attention.title}</h3>
                      <p className="text-xs text-[#B45309] mt-0.5">{pulse.needs_attention.description}</p>
                    </div>
                  </div>
                  <button 
                    onClick={handleResolveNeedsAttention}
                    className="bg-white hover:bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] font-bold text-xs px-4 py-2.5 rounded-xl transition-colors shadow-2xs whitespace-nowrap"
                  >
                    Mark Resolved
                  </button>
                </div>
              </section>
            )}

            {/* Today's Timeline with Filtering */}
            <section className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-[#1A1A1A] flex items-center gap-2">
                  <Clock className="w-5 h-5 text-[#E85D3F]" />
                  Family Activity Timeline
                </h2>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
                  {['ALL', 'MEDICATION', 'CHECK_IN', 'REMINDER', 'EMERGENCY'].map(f => (
                    <button
                      key={f}
                      onClick={() => setTimelineFilter(f)}
                      className={`px-3 py-1 rounded-xl font-semibold transition-colors ${
                        timelineFilter === f
                          ? 'bg-[#E85D3F] text-white shadow-2xs'
                          : 'bg-white border border-[#E6E2D6] text-[#666] hover:bg-[#FAFAF9]'
                      }`}
                    >
                      {f.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>
              
              <div className="bg-white rounded-3xl p-6 border border-[#F2EFEA] shadow-[0_4px_20px_rgb(0,0,0,0.02)] relative">
                {filteredTimeline.length === 0 ? (
                  <div className="text-center py-8 text-[#8C857B] text-sm font-medium">
                    No activity recorded in this category yet.
                  </div>
                ) : (
                  <div className="space-y-6 relative before:absolute before:left-[19px] before:top-3 before:bottom-3 before:w-0.5 before:bg-[#F2EFEA]">
                    {filteredTimeline.map((event) => {
                      const date = new Date(event.timestamp);
                      const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                      const isEmergency = event.severity === 'CRITICAL' || event.event_type === 'EMERGENCY';
                      const isMed = event.event_type === 'MEDICATION';
                      const isLocation = event.event_type === 'LOCATION';
                      
                      return (
                        <div key={event.id} className="flex items-start gap-4 relative z-10">
                          <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
                            isEmergency
                              ? 'bg-red-50 border-red-200 text-[#DC2626]'
                              : isMed
                              ? 'bg-blue-50 border-blue-200 text-[#2563EB]'
                              : isLocation
                              ? 'bg-cyan-50 border-cyan-200 text-cyan-700'
                              : 'bg-[#FAFAF9] border-[#E6E2D6] text-[#059669]'
                          }`}>
                            {isEmergency ? (
                              <AlertTriangle className="w-5 h-5" />
                            ) : isMed ? (
                              <Pill className="w-4 h-4" />
                            ) : isLocation ? (
                              <MapPin className="w-4 h-4" />
                            ) : (
                              <CheckCircle2 className="w-4 h-4" />
                            )}
                          </div>

                          <div className="flex-1 bg-[#FAFAF9]/60 hover:bg-[#FAFAF9] rounded-2xl p-3.5 border border-[#F2EFEA] transition-colors">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-sm font-bold text-[#1A1A1A] flex items-center gap-1.5">
                                {event.title}
                              </p>
                              <span className="text-[11px] font-mono text-[#8C857B] whitespace-nowrap">{timeStr}</span>
                            </div>
                            {event.description && (
                              <p className="text-xs text-[#666] mt-1">{event.description}</p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </>
        )}

        {/* ─── TAB 2: MEDICATIONS WORKFLOW ───────────────────────── */}
        {activeTab === 'medications' && (
          <section className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-[#1A1A1A]">Prescription & Dose Adherence</h2>
                <p className="text-xs text-[#8C857B]">Track daily doses, schedule, and pharmacy refill stocks</p>
              </div>
              <button
                onClick={() => setIsAddMedModalOpen(true)}
                className="bg-[#E85D3F] hover:bg-[#D44B2E] text-white px-4 py-2.5 rounded-xl font-semibold text-xs flex items-center gap-1.5 shadow-sm transition-colors"
              >
                <Plus className="w-4 h-4" /> Add Medicine
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {medications.map(med => (
                <div key={med.id} className="bg-white rounded-3xl p-6 border border-[#F2EFEA] shadow-sm flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-10 h-10 rounded-2xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center font-bold">
                          <Pill className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="font-bold text-[#1A1A1A] text-base">{med.name}</h3>
                          <p className="text-xs text-[#8C857B]">{med.dosage} • {med.schedule}</p>
                        </div>
                      </div>
                      <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${
                        med.stock <= 10 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                      }`}>
                        {med.stock} tabs left
                      </span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#F2EFEA] flex items-center justify-between gap-2">
                    <span className="text-xs text-[#8C857B] font-medium">Record today&apos;s dose:</span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleLogMedication(med.id, 'TAKEN')}
                        className="min-h-12 bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#059669] px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-[#059669]"
                        aria-label={`Mark dose of ${med.name} as taken`}
                      >
                        <Check className="w-4 h-4" /> Taken
                      </button>
                      <button
                        onClick={() => handleLogMedication(med.id, 'MISSED')}
                        className="min-h-12 bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-[#DC2626]"
                        aria-label={`Mark dose of ${med.name} as missed`}
                      >
                        <X className="w-4 h-4" /> Missed
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* ─── TAB 3: APPOINTMENTS WORKFLOW ──────────────────────── */}
        {activeTab === 'appointments' && (
          <section className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-[#1A1A1A]">Doctor Consultations</h2>
                <p className="text-xs text-[#8C857B]">Scheduled hospital and clinic visits with specialist doctors</p>
              </div>
              <button
                onClick={() => setIsAddApptModalOpen(true)}
                className="bg-[#E85D3F] hover:bg-[#D44B2E] text-white px-4 py-2.5 rounded-xl font-semibold text-xs flex items-center gap-1.5 shadow-sm transition-colors"
              >
                <Plus className="w-4 h-4" /> New Appointment
              </button>
            </div>

            <div className="space-y-4">
              {appointments.length === 0 ? (
                <div className="bg-white rounded-3xl p-8 text-center text-[#8C857B] border border-[#F2EFEA]">
                  No upcoming appointments scheduled.
                </div>
              ) : (
                appointments.map(appt => {
                  const apptDate = new Date(appt.date);
                  const isUpcoming = appt.status === 'UPCOMING';
                  const isConfirmed = appt.status === 'CONFIRMED';
                  
                  return (
                    <div key={appt.id} className="bg-white rounded-3xl p-6 border border-[#F2EFEA] shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                      <div className="flex items-start gap-4">
                        <div className="w-12 h-12 rounded-2xl bg-[#FEF3C7] text-[#D97706] flex items-center justify-center shrink-0">
                          <CalendarCheck className="w-6 h-6" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="font-bold text-[#1A1A1A] text-base">{appt.doctor_name}</h3>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#FAFAF9] border border-[#E6E2D6] text-[#666]">
                              {appt.specialty || 'General'}
                            </span>
                          </div>
                          <p className="text-xs text-[#8C857B] mt-0.5">
                            {apptDate.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} at {apptDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • {appt.location || 'Hospital'}
                          </p>
                          {appt.notes && (
                            <p className="text-xs text-[#999] mt-1 italic font-serif">&ldquo;{appt.notes}&rdquo;</p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                        <span className={`text-xs font-bold px-3 py-1.5 rounded-xl ${
                          appt.status === 'COMPLETED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : appt.status === 'CONFIRMED'
                            ? 'bg-blue-100 text-blue-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}>
                          {appt.status}
                        </span>

                        {isUpcoming && (
                          <button
                            onClick={() => handleUpdateApptStatus(appt.id, 'CONFIRMED')}
                            className="text-xs font-bold px-3 py-1.5 rounded-xl bg-[#2D2D2D] hover:bg-[#1A1A1A] text-white transition-colors"
                          >
                            Confirm
                          </button>
                        )}
                        {isConfirmed && (
                          <button
                            onClick={() => handleUpdateApptStatus(appt.id, 'COMPLETED')}
                            className="text-xs font-bold px-3 py-1.5 rounded-xl bg-[#059669] hover:bg-[#047857] text-white transition-colors"
                          >
                            Completed
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}

      </main>

      {/* ─── Floating Bottom Quick Actions ───────────────────────── */}
      <div className="fixed bottom-6 left-0 right-0 px-6 flex justify-center z-30">
        <div className="bg-white/95 backdrop-blur-md rounded-full shadow-[0_12px_40px_rgb(0,0,0,0.12)] border border-[#F2EFEA] p-2 flex items-center gap-2">
          
          <button 
            onClick={() => setIsCallModalOpen(true)}
            className="flex items-center gap-2 bg-[#FDFBF7] hover:bg-[#F2EFEA] text-[#2D2D2D] px-5 py-3 rounded-full font-bold text-sm transition-all hover:scale-102"
          >
            <Phone className="w-4 h-4 text-[#059669]" />
            Call Mom
          </button>
          
          <button 
            onClick={() => setIsAiModalOpen(true)}
            className="flex items-center gap-2 bg-[#E85D3F] hover:bg-[#D44B2E] text-white px-6 py-3 rounded-full font-bold text-sm shadow-sm transition-all hover:scale-102"
          >
            <Sparkles className="w-4 h-4" />
            DOR AI Companion
          </button>

          <button 
            onClick={handleTriggerSimulatedSos}
            className="flex items-center justify-center w-12 h-12 bg-red-50 hover:bg-red-100 text-[#DC2626] rounded-full transition-all border border-red-200"
            title="Emergency SOS"
          >
            <ShieldAlert className="w-5 h-5" />
          </button>
          
        </div>
      </div>

      {/* ─── MODAL 1: AI VOICE COMPANION DRAWER ─────────────────────── */}
      {isAiModalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-50 flex justify-center items-end sm:items-center p-0 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col h-[80vh] sm:h-[650px] overflow-hidden border border-[#F2EFEA]">
            
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-[#F2EFEA] flex items-center justify-between bg-gradient-to-r from-[#FFF5F2] to-white">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#E85D3F] text-white flex items-center justify-center shadow-xs">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-[#1A1A1A] text-base leading-tight">DOR AI Voice Companion</h3>
                  <p className="text-xs text-[#8C857B]">Hindi & English intelligent elder assistance</p>
                </div>
              </div>
              <button 
                onClick={() => setIsAiModalOpen(false)}
                className="min-w-12 min-h-12 rounded-xl hover:bg-gray-100 flex items-center justify-center text-[#8C857B] focus-visible:outline-2 focus-visible:outline-[#E85D3F]"
                aria-label="Close AI Companion dialog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Conversation Log */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-[#FDFBF7]">
              {aiConversation.map((msg, i) => (
                <div 
                  key={i} 
                  className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div className={`max-w-[85%] rounded-2xl p-4 text-sm font-medium leading-relaxed ${
                    msg.sender === 'user'
                      ? 'bg-[#2D2D2D] text-white rounded-tr-xs'
                      : 'bg-white text-[#2D2D2D] border border-[#F2EFEA] shadow-xs rounded-tl-xs'
                  }`}>
                    {msg.text}
                  </div>
                  {msg.action && (
                    <span className="text-[11px] font-bold text-[#059669] mt-1 px-2 py-0.5 bg-emerald-50 rounded-md border border-emerald-200">
                      ✓ {msg.action}
                    </span>
                  )}
                </div>
              ))}
              {aiLoading && (
                <div className="flex items-center gap-2 text-xs text-[#8C857B] italic">
                  <div className="w-3 h-3 bg-[#E85D3F] rounded-full animate-ping"></div>
                  DOR is thinking...
                </div>
              )}
            </div>

            {/* Quick Prompts */}
            <div className="px-4 py-2 border-t border-[#F2EFEA] bg-white flex gap-2 overflow-x-auto">
              {[
                "Maa ne amlodipine li?",
                "Doctor appointment kab hai?",
                "Maine dawai le li",
                "Namaste Maa, kaisa hai sab?"
              ].map((prompt, idx) => (
                <button
                  key={idx}
                  onClick={() => handleSendAiMessage(prompt)}
                  className="px-3 py-1.5 rounded-xl bg-[#FAFAF9] hover:bg-[#FFF5F2] hover:text-[#E85D3F] border border-[#E6E2D6] text-xs font-semibold whitespace-nowrap transition-colors"
                >
                  {prompt}
                </button>
              ))}
            </div>

            {/* Input Bar */}
            <div className="p-4 border-t border-[#F2EFEA] bg-white flex items-center gap-2">
              <input
                type="text"
                placeholder="Type in Hindi or English (e.g. 'Did mom take pills?')..."
                value={aiMessage}
                onChange={(e) => setAiMessage(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSendAiMessage()}
                className="flex-1 px-4 py-3 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] focus:outline-none focus:ring-2 focus:ring-[#E85D3F]/20 text-sm font-medium"
              />
              <button
                onClick={() => handleSendAiMessage()}
                disabled={aiLoading || !aiMessage.trim()}
                className="w-11 h-11 rounded-xl bg-[#E85D3F] hover:bg-[#D44B2E] text-white flex items-center justify-center shrink-0 disabled:opacity-50 transition-colors"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ─── MODAL 2: CALL MOM ACTION MODAL ────────────────────────── */}
      {isCallModalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm rounded-3xl p-6 shadow-2xl border border-[#F2EFEA] space-y-5 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-[#059669] flex items-center justify-center">
                  <PhoneCall className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-[#1A1A1A] text-base">Connect with Mom</h3>
                  <p className="text-xs text-[#8C857B]">Meena Sharma • +91 99999 99999</p>
                </div>
              </div>
              <button 
                onClick={() => setIsCallModalOpen(false)} 
                className="min-w-12 min-h-12 flex items-center justify-center rounded-xl text-[#8C857B] hover:text-[#2D2D2D] hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-[#E85D3F]"
                aria-label="Close call dialog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <a
                href="tel:+919999999999"
                className="w-full bg-[#059669] hover:bg-[#047857] text-white py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition-colors"
              >
                <Phone className="w-4 h-4" />
                Direct Phone Call
              </a>

              <a
                href="https://wa.me/919999999999?text=Namaste%20Maa!%20Aap%20kaise%20ho?"
                target="_blank"
                rel="noreferrer"
                className="w-full bg-[#25D366] hover:bg-[#20ba5a] text-white py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                WhatsApp Message
              </a>

              <button
                onClick={handleLogCallCheckin}
                className="w-full bg-[#FAFAF9] hover:bg-[#F2EFEA] border border-[#E6E2D6] text-[#2D2D2D] py-3.5 rounded-xl font-bold text-sm transition-colors"
              >
                Log Call Check-in to Timeline
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── MODAL 3: ADD MEDICATION MODAL ─────────────────────────── */}
      {isAddMedModalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl p-6 shadow-2xl border border-[#F2EFEA] space-y-5 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-[#1A1A1A] text-lg">Add New Prescription</h3>
              <button 
                onClick={() => setIsAddMedModalOpen(false)} 
                className="min-w-12 min-h-12 flex items-center justify-center rounded-xl text-[#8C857B] hover:text-[#2D2D2D] hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-[#E85D3F]"
                aria-label="Close prescription dialog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddMedication} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-[#8C857B] uppercase">Medication Name</label>
                <input
                  type="text"
                  placeholder="e.g. Telmisartan 40mg"
                  required
                  value={newMed.name}
                  onChange={(e) => setNewMed({ ...newMed, name: e.target.value })}
                  className="w-full mt-1 px-4 py-3 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] text-sm font-medium"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#8C857B] uppercase">Dosage</label>
                  <input
                    type="text"
                    placeholder="e.g. 1 tablet"
                    required
                    value={newMed.dosage}
                    onChange={(e) => setNewMed({ ...newMed, dosage: e.target.value })}
                    className="w-full mt-1 px-4 py-3 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] text-sm font-medium"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#8C857B] uppercase">Stock (Tablets)</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={newMed.stock}
                    onChange={(e) => setNewMed({ ...newMed, stock: parseInt(e.target.value) || 30 })}
                    className="w-full mt-1 px-4 py-3 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] text-sm font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-[#8C857B] uppercase">Schedule & Instructions</label>
                <input
                  type="text"
                  placeholder="e.g. Morning, After Breakfast"
                  required
                  value={newMed.schedule}
                  onChange={(e) => setNewMed({ ...newMed, schedule: e.target.value })}
                  className="w-full mt-1 px-4 py-3 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] text-sm font-medium"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-[#E85D3F] hover:bg-[#D44B2E] text-white py-3.5 rounded-xl font-bold text-sm shadow-sm transition-colors mt-2"
              >
                Save Prescription
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL 4: ADD APPOINTMENT MODAL ────────────────────────── */}
      {isAddApptModalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl p-6 shadow-2xl border border-[#F2EFEA] space-y-5 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-[#1A1A1A] text-lg">Book Doctor Consultation</h3>
              <button 
                onClick={() => setIsAddApptModalOpen(false)} 
                className="min-w-12 min-h-12 flex items-center justify-center rounded-xl text-[#8C857B] hover:text-[#2D2D2D] hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-[#E85D3F]"
                aria-label="Close consultation dialog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddAppointment} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-[#8C857B] uppercase">Doctor Name</label>
                <input
                  type="text"
                  placeholder="e.g. Dr. Sunita Mishra"
                  required
                  value={newAppt.doctor_name}
                  onChange={(e) => setNewAppt({ ...newAppt, doctor_name: e.target.value })}
                  className="w-full mt-1 px-4 py-3 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] text-sm font-medium"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#8C857B] uppercase">Specialty</label>
                  <input
                    type="text"
                    placeholder="e.g. Cardiologist"
                    value={newAppt.specialty}
                    onChange={(e) => setNewAppt({ ...newAppt, specialty: e.target.value })}
                    className="w-full mt-1 px-4 py-3 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] text-sm font-medium"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#8C857B] uppercase">Date & Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={newAppt.date}
                    onChange={(e) => setNewAppt({ ...newAppt, date: e.target.value })}
                    className="w-full mt-1 px-3 py-3 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] text-sm font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-[#8C857B] uppercase">Hospital / Clinic Location</label>
                <input
                  type="text"
                  placeholder="e.g. Apollo Hospitals, Bhubaneswar"
                  value={newAppt.location}
                  onChange={(e) => setNewAppt({ ...newAppt, location: e.target.value })}
                  className="w-full mt-1 px-4 py-3 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] text-sm font-medium"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-[#8C857B] uppercase">Notes</label>
                <textarea
                  placeholder="e.g. Carry blood report and past prescriptions"
                  rows={2}
                  value={newAppt.notes}
                  onChange={(e) => setNewAppt({ ...newAppt, notes: e.target.value })}
                  className="w-full mt-1 px-4 py-2.5 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] text-sm font-medium"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-[#E85D3F] hover:bg-[#D44B2E] text-white py-3.5 rounded-xl font-bold text-sm shadow-sm transition-colors mt-2"
              >
                Schedule Appointment
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL 5: RESOLVE SOS MODAL ────────────────────────────── */}
      {isResolveSosModalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl p-6 shadow-2xl border border-[#F2EFEA] space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-[#DC2626] text-lg flex items-center gap-2">
                <ShieldAlert className="w-5 h-5" /> Resolve Emergency Alert
              </h3>
              <button 
                onClick={() => setIsResolveSosModalOpen(false)} 
                className="min-w-12 min-h-12 flex items-center justify-center rounded-xl text-[#8C857B] hover:text-[#2D2D2D] hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-red-600"
                aria-label="Close emergency resolution dialog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-[#8C857B]">
              Add resolution notes before marking the emergency as safe and resolved.
            </p>

            <textarea
              placeholder="e.g. Spoke to Mom. She accidentally pressed button, vitals normal."
              rows={3}
              value={sosResolutionText}
              onChange={(e) => setSosResolutionText(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] text-sm font-medium focus:outline-none focus:ring-2 focus:ring-red-200"
            />

            <div className="flex items-center gap-2 pt-2">
              <button
                onClick={() => setIsResolveSosModalOpen(false)}
                className="flex-1 bg-white hover:bg-gray-50 border border-[#E6E2D6] text-[#666] py-3 rounded-xl font-semibold text-xs"
              >
                Cancel
              </button>
              <button
                onClick={handleResolveSos}
                className="flex-1 bg-[#DC2626] hover:bg-red-700 text-white py-3 rounded-xl font-bold text-xs shadow-sm"
              >
                Confirm Resolved
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
