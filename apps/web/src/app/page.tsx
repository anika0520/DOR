"use client";

import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import { Sparkles, ShieldCheck, ArrowRight } from 'lucide-react';

export default function Home() {
  const [phone, setPhone] = useState('8888888888');
  const [otp, setOtp] = useState('');
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();

  const handleSendOtp = async (inputPhone?: string) => {
    const rawPhone = (inputPhone || phone).trim();
    if (!rawPhone || rawPhone.length < 10) {
      setError("Please enter a valid 10-digit mobile number");
      return;
    }
    setError('');
    setLoading(true);
    try {
      const formattedPhone = rawPhone.startsWith('+91') ? rawPhone : '+91' + rawPhone.replace(/\D/g, '');
      const res = await apiFetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: formattedPhone })
      });
      if (res.ok) {
        setStep('otp');
        setOtp('123456'); // Pre-fill demo OTP for quick testing
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data.detail || "Failed to send OTP. Please try again.");
      }
    } catch {
      setError("Cannot connect to DOR API server on port 8000.");
    }
    setLoading(false);
  };

  const handleVerifyOtp = async () => {
    if (!otp || otp.length !== 6) {
      setError("Please enter the 6-digit OTP");
      return;
    }
    setError('');
    setLoading(true);
    try {
      const formattedPhone = phone.startsWith('+91') ? phone : '+91' + phone.replace(/\D/g, '');
      const res = await apiFetch("/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: formattedPhone, otp })
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof window !== 'undefined') {
          localStorage.setItem('user', JSON.stringify(data));
          if (data.access_token) {
            localStorage.setItem('token', data.access_token);
          }
        }
        if (data.family_id) {
          router.push('/dashboard');
        } else {
          router.push('/family/setup');
        }
      } else {
        const errData = await res.json().catch(() => ({}));
        setError(errData.detail || "Verification failed. Try demo OTP: 123456");
      }
    } catch {
      setError("Connection error. Ensure backend is running.");
    }
    setLoading(false);
  };

  const selectDemoUser = (num: string) => {
    setPhone(num);
    setError('');
  };

  return (
    <div className="min-h-screen bg-[#FDFBF7] flex flex-col items-center justify-center p-4 font-sans text-[#2D2D2D]">
      <div className="w-full max-w-md bg-white rounded-3xl p-8 shadow-[0_8px_30px_rgb(0,0,0,0.06)] border border-[#F2EFEA]">
        
        {/* Brand Header */}
        <div className="text-center space-y-2 mb-8">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFF5F2] text-[#E85D3F] text-xs font-semibold uppercase tracking-wider mb-2">
            <Sparkles className="w-3.5 h-3.5" />
            Family Presence Platform
          </div>
          <h1 className="text-4xl font-extrabold tracking-tight text-[#E85D3F]">DOR</h1>
          <p className="text-[#8C857B] font-medium text-sm tracking-wide">
            दूरियों के पार, अपनों से जुड़ी एक डोर
          </p>
        </div>

        {error && (
          <div className="mb-6 p-3 bg-red-50 border border-red-200 text-red-600 text-sm rounded-xl">
            {error}
          </div>
        )}

        {step === 'phone' ? (
          <div className="space-y-6">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-[#1A1A1A]">Sign in to your family</h2>
              <p className="text-sm text-[#8C857B]">Enter your phone number to receive a secure login code</p>
            </div>

            <div className="space-y-4">
              <div className="relative">
                <div className="absolute inset-y-0 left-0 flex items-center pl-4 pointer-events-none">
                  <span className="text-[#8C857B] font-medium">+91</span>
                </div>
                <input 
                  type="tel" 
                  placeholder="10-digit mobile number" 
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  className="w-full pl-14 pr-4 py-3.5 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] focus:outline-none focus:ring-2 focus:ring-[#E85D3F]/20 focus:border-[#E85D3F] font-medium transition-all"
                />
              </div>

              <Button 
                onClick={() => handleSendOtp()}
                disabled={loading}
                className="w-full bg-[#2D2D2D] hover:bg-[#1A1A1A] text-white py-6 rounded-xl font-semibold text-base transition-all flex items-center justify-center gap-2"
              >
                {loading ? "Sending..." : "Get OTP"}
                <ArrowRight className="w-4 h-4" />
              </Button>
            </div>

            {/* Quick Demo Shortcuts */}
            <div className="pt-4 border-t border-[#F2EFEA]">
              <p className="text-xs font-semibold text-[#8C857B] uppercase tracking-wider mb-2.5">
                Quick Demo Accounts
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => selectDemoUser('8888888888')}
                  className={`text-left p-2.5 rounded-xl border text-xs transition-all ${
                    phone === '8888888888'
                      ? 'border-[#E85D3F] bg-[#FFF5F2] font-semibold text-[#E85D3F]'
                      : 'border-[#E6E2D6] hover:bg-[#FAFAF9] text-[#555]'
                  }`}
                >
                  <span className="block font-bold">Anika Sharma</span>
                  <span className="text-[11px] opacity-80">Child (Daughter)</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectDemoUser('9999999999')}
                  className={`text-left p-2.5 rounded-xl border text-xs transition-all ${
                    phone === '9999999999'
                      ? 'border-[#E85D3F] bg-[#FFF5F2] font-semibold text-[#E85D3F]'
                      : 'border-[#E6E2D6] hover:bg-[#FAFAF9] text-[#555]'
                  }`}
                >
                  <span className="block font-bold">Meena Sharma</span>
                  <span className="text-[11px] opacity-80">Parent (Mother)</span>
                </button>
              </div>
            </div>

          </div>
        ) : (
          <div className="space-y-6">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-bold text-[#1A1A1A]">Verify OTP</h2>
                <button 
                  onClick={() => setStep('phone')} 
                  className="text-xs text-[#E85D3F] hover:underline font-medium"
                >
                  Change number
                </button>
              </div>
              <p className="text-sm text-[#8C857B]">Enter 6-digit code sent to +91 {phone}</p>
            </div>

            <div className="space-y-4">
              <input 
                type="text" 
                placeholder="123456" 
                value={otp}
                maxLength={6}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                className="w-full px-4 py-3.5 rounded-xl border border-[#E6E2D6] bg-[#FAFAF9] focus:outline-none focus:ring-2 focus:ring-[#E85D3F]/20 focus:border-[#E85D3F] text-center tracking-[0.35em] font-mono text-xl font-bold text-[#2D2D2D]"
              />

              <div className="flex items-center justify-between text-xs text-[#8C857B]">
                <span className="flex items-center gap-1 text-[#059669] font-medium">
                  <ShieldCheck className="w-3.5 h-3.5" /> Demo OTP: 123456
                </span>
                <button 
                  type="button" 
                  onClick={() => setOtp('123456')}
                  className="text-[#E85D3F] hover:underline font-medium"
                >
                  Auto-fill
                </button>
              </div>

              <Button 
                onClick={handleVerifyOtp}
                disabled={loading}
                className="w-full bg-[#E85D3F] hover:bg-[#D44B2E] text-white py-6 rounded-xl font-semibold text-base transition-all"
              >
                {loading ? "Verifying..." : "Verify & Enter DOR"}
              </Button>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
