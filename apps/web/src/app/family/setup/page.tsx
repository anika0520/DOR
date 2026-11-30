"use client";

import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { useRouter } from 'next/navigation';
import { apiFetch, type SessionUser } from '@/lib/api';
import { Users, Copy, Check, ArrowRight, ArrowLeft } from 'lucide-react';

export default function FamilySetup() {
  const [mode, setMode] = useState<'select' | 'create' | 'join' | 'success'>('select');
  const [familyName, setFamilyName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [generatedCode, setGeneratedCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [user, setUser] = useState<SessionUser | null>(null);
  
  const router = useRouter();

  useEffect(() => {
    const userData = localStorage.getItem('user');
    if (!userData) {
      router.push('/');
      return;
    }
    const parsed = JSON.parse(userData);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUser(parsed);
    if (parsed.family_id) {
      // Already has family
      router.push('/dashboard');
    }
  }, [router]);

  const handleCreateFamily = async () => {
    if (!familyName.trim() || !user) {
      setError("Please enter a family name");
      return;
    }
    setError('');
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const res = await apiFetch("/family/create", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          ...(token ? { "Authorization": `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ user_id: user.user_id, name: familyName.trim() })
      });
      if (res.ok) {
        const data = await res.json();
        setGeneratedCode(data.invite_code);
        
        const updatedUser = { ...user, family_id: data.family_id };
        localStorage.setItem('user', JSON.stringify(updatedUser));
        setUser(updatedUser);
        
        setMode('success');
      } else {
        const errData = await res.json().catch(() => ({}));
        setError(errData.detail || "Failed to create family group");
      }
    } catch (e) {
      setError("Network error while creating family");
    }
    setLoading(false);
  };

  const handleJoinFamily = async (codeToJoin?: string) => {
    const code = (codeToJoin || inviteCode).trim().toUpperCase();
    if (!code || !user) {
      setError("Please enter an invite code");
      return;
    }
    setError('');
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const res = await apiFetch("/family/join", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          ...(token ? { "Authorization": `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ user_id: user.user_id, invite_code: code })
      });
      if (res.ok) {
        const data = await res.json();
        const updatedUser = { ...user, family_id: data.family_id };
        localStorage.setItem('user', JSON.stringify(updatedUser));
        setUser(updatedUser);
        router.push('/dashboard');
      } else {
        const errData = await res.json().catch(() => ({}));
        setError(errData.detail || "Invalid invite code. Try DOR-1234");
      }
    } catch (e) {
      setError("Network error while joining family");
    }
    setLoading(false);
  };

  const handleCopyCode = () => {
    navigator.clipboard.writeText(generatedCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="min-h-screen bg-[#FDFBF7] flex flex-col items-center justify-center p-4 font-sans text-[#2D2D2D]">
      <div className="w-full max-w-md bg-white rounded-3xl p-8 shadow-[0_8px_30px_rgb(0,0,0,0.06)] border border-[#F2EFEA]">
        
        <div className="text-center space-y-2 mb-8">
          <div className="w-12 h-12 rounded-2xl bg-[#FFF5F2] text-[#E85D3F] flex items-center justify-center mx-auto mb-3">
            <Users className="w-6 h-6" />
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-[#1A1A1A]">Family Setup</h1>
          <p className="text-[#8C857B] font-medium text-sm">Connect your parents and loved ones on DOR.</p>
        </div>

        {error && (
          <div className="mb-6 p-3 bg-red-50 border border-red-200 text-red-600 text-sm rounded-xl">
            {error}
          </div>
        )}

        {mode === 'select' && (
          <div className="space-y-4">
            <Button 
              onClick={() => { setError(''); setMode('create'); }}
              className="w-full bg-[#E85D3F] hover:bg-[#D44B2E] text-white py-6 rounded-xl font-semibold text-base shadow-sm"
            >
              Create a New Family Group
            </Button>
            <Button 
              onClick={() => { setError(''); setMode('join'); }}
              variant="outline"
              className="w-full border border-[#E6E2D6] text-[#2D2D2D] py-6 rounded-xl font-semibold text-base hover:bg-[#FAFAF9]"
            >
              Join Existing Family with Code
            </Button>

            <div className="pt-4 border-t border-[#F2EFEA] text-center">
              <button 
                onClick={() => handleJoinFamily('DOR-1234')}
                className="text-xs text-[#8C857B] hover:text-[#E85D3F] font-medium transition-colors"
              >
                Quick Join: Sharma Family (Code: DOR-1234)
              </button>
            </div>
          </div>
        )}

        {mode === 'create' && (
          <div className="space-y-6">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-[#1A1A1A]">Create Family</h2>
              <p className="text-sm text-[#8C857B]">Give your family group a name (e.g. The Sharmas)</p>
            </div>
            <div className="space-y-4">
              <input 
                type="text" 
                placeholder="e.g. Sharma Family" 
                value={familyName}
                onChange={(e) => setFamilyName(e.target.value)}
                className="w-full px-4 py-3.5 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] focus:outline-none focus:ring-2 focus:ring-[#E85D3F]/20 focus:border-[#E85D3F] font-medium"
              />
              <Button 
                onClick={handleCreateFamily}
                disabled={loading}
                className="w-full bg-[#E85D3F] hover:bg-[#D44B2E] text-white py-6 rounded-xl font-semibold text-base shadow-sm"
              >
                {loading ? "Creating..." : "Create Family Group"}
              </Button>
              <button 
                onClick={() => { setError(''); setMode('select'); }} 
                className="w-full text-sm text-[#8C857B] hover:text-[#2D2D2D] flex items-center justify-center gap-1 font-medium pt-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
            </div>
          </div>
        )}

        {mode === 'join' && (
          <div className="space-y-6">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-[#1A1A1A]">Join Family</h2>
              <p className="text-sm text-[#8C857B]">Enter the invite code shared by your family member</p>
            </div>
            <div className="space-y-4">
              <input 
                type="text" 
                placeholder="DOR-1234" 
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                className="w-full px-4 py-3.5 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] focus:outline-none focus:ring-2 focus:ring-[#E85D3F]/20 focus:border-[#E85D3F] text-center font-mono font-bold text-xl tracking-wider uppercase"
              />
              <Button 
                onClick={() => handleJoinFamily()}
                disabled={loading}
                className="w-full bg-[#E85D3F] hover:bg-[#D44B2E] text-white py-6 rounded-xl font-semibold text-base shadow-sm"
              >
                {loading ? "Joining..." : "Join Family Group"}
              </Button>
              <div className="flex items-center justify-between text-xs text-[#8C857B] pt-1">
                <button 
                  onClick={() => handleJoinFamily('DOR-1234')} 
                  className="text-[#E85D3F] hover:underline font-medium"
                >
                  Use Demo: DOR-1234
                </button>
                <button 
                  onClick={() => { setError(''); setMode('select'); }} 
                  className="hover:text-[#2D2D2D] flex items-center gap-1 font-medium"
                >
                  <ArrowLeft className="w-3 h-3" /> Back
                </button>
              </div>
            </div>
          </div>
        )}

        {mode === 'success' && (
          <div className="space-y-6 text-center">
            <div className="w-16 h-16 bg-[#ECFDF5] text-[#059669] rounded-2xl flex items-center justify-center mx-auto mb-2 text-2xl font-bold">
              ✓
            </div>
            <div className="space-y-1">
              <h2 className="text-2xl font-bold text-[#1A1A1A]">Family Connected!</h2>
              <p className="text-sm text-[#8C857B]">Share this invite code with parents or siblings so they can connect.</p>
            </div>
            
            <div className="bg-[#FAFAF9] border border-[#E6E2D6] rounded-2xl p-5 my-4 flex items-center justify-between">
              <span className="text-2xl font-mono font-extrabold text-[#E85D3F] tracking-widest">{generatedCode}</span>
              <button 
                onClick={handleCopyCode}
                className="px-3 py-1.5 rounded-lg border border-[#E6E2D6] hover:bg-white text-xs font-semibold flex items-center gap-1 text-[#2D2D2D] transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#059669]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>

            <Button 
              onClick={() => router.push('/dashboard')}
              className="w-full bg-[#2D2D2D] hover:bg-[#1A1A1A] text-white py-6 rounded-xl font-semibold text-base shadow-sm flex items-center justify-center gap-2"
            >
              Enter Family Dashboard <ArrowRight className="w-4 h-4" />
            </Button>
          </div>
        )}

      </div>
    </div>
  );
}
