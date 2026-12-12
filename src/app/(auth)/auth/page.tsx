'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useSendOtp, useVerifyOtp, useLogin, useSignup, useGoogleLogin } from '@/hooks'
import { token } from '@/lib/api'

const C = { bg: '#07090f', card: '#111827', sf: '#0c0f1c', border: '#1e2a3a', teal: '#00c9a7', gold: '#f5a623', text: '#e8ecff', sub: '#7a8aaa', muted: '#2e3a4e', red: '#ff4d6d', borderHi: '#2c3a4a', orange: '#ff8c42' }
const FD = "'Playfair Display',Georgia,serif"; const FM = "'JetBrains Mono',monospace"
const CCS = [{ c: '+233', f: '🇬🇭', n: 'Ghana' }, { c: '+234', f: '🇳🇬', n: 'Nigeria' }, { c: '+254', f: '🇰🇪', n: 'Kenya' }, { c: '+225', f: '🇨🇮', n: "Côte d'Ivoire" }, { c: '+221', f: '🇸🇳', n: 'Senegal' }, { c: '+237', f: '🇨🇲', n: 'Cameroon' }, { c: '+27', f: '🇿🇦', n: 'South Africa' }, { c: '+255', f: '🇹🇿', n: 'Tanzania' }]

export default function AuthPage() {
  const router = useRouter()
  const [mode, setMode] = useState<'login' | 'signup' | 'phone'>('login')
  const [step, setStep] = useState<'input' | 'otp'>('input')
  
  // Email states
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [name, setName] = useState('')
  
  // Phone states
  const [phone, setPhone] = useState(''); const [cc, setCC] = useState('+233')
  const [otp, setOtp] = useState(Array(6).fill('')); const [err, setErr] = useState(''); const [cd, setCd] = useState(0)
  
  const refs = useRef<(HTMLInputElement | null)[]>([])
  const sendOtp = useSendOtp(); const verifyOtp = useVerifyOtp()
  const login = useLogin(); const signup = useSignup()
  const googleLogin = useGoogleLogin()

  const getInviteCode = () => typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('invite') : null

  useEffect(() => { 
    if (token.get()) {
      const invite = getInviteCode()
      router.replace(invite ? `/join/${invite}` : '/home') 
    }
  }, [router])

  useEffect(() => { if (cd <= 0) return; const t = setTimeout(() => setCd(c => c - 1), 1000); return () => clearTimeout(t) }, [cd])

  const handleEmailAuth = async () => {
    setErr('')
    if (mode === 'login') {
      const res = await login.mutateAsync({ email, password })
      if (res.error) setErr(res.error)
      else router.replace(getInviteCode() ? `/join/${getInviteCode()}` : '/home')
    } else {
      const res = await signup.mutateAsync({ email, password, name })
      if (res.error) setErr(res.error)
      else router.replace(getInviteCode() ? `/join/${getInviteCode()}` : '/home')
    }
  }

  const handleSend = async () => {
    const d = phone.replace(/\D/g, ''); if (d.length < 7) { setErr('Enter a valid phone number'); return }
    setErr(''); const { error } = await sendOtp.mutateAsync({ phone: d, cc })
    if (error) { setErr(String(error)); return }
    setStep('otp'); setCd(60); setOtp(Array(6).fill('')); setTimeout(() => refs.current[0]?.focus(), 120)
  }

  const handleVerify = async (digits = otp) => {
    if (digits.join('').length < 6) { setErr('Enter the 6-digit code'); return }
    setErr(''); const { error } = await verifyOtp.mutateAsync({ phone: phone.replace(/\D/g, ''), cc, code: digits.join('') })
    if (error) { setErr(String(error)); return }
    router.replace(getInviteCode() ? `/join/${getInviteCode()}` : '/home')
  }

  const handleOtpChange = (v: string, i: number) => {
    const d = v.replace(/\D/g, '').slice(-1); const n = [...otp]; n[i] = d; setOtp(n); setErr('')
    if (d && i < 5) refs.current[i + 1]?.focus()
    if (n.every(x => x)) setTimeout(() => handleVerify(n), 80)
  }

  const handleKeyDown = (e: React.KeyboardEvent, i: number) => { if (e.key === 'Backspace' && !otp[i] && i > 0) refs.current[i - 1]?.focus() }

  const Dots = () => <span style={{ display: 'flex', gap: 3 }}>{[0, 1, 2].map(i => <span key={i} style={{ width: 5, height: 5, borderRadius: '50%', background: 'currentColor', animation: `pulse .8s ${i * .2}s infinite` }} />)}</span>

  const isPending = login.isPending || signup.isPending || sendOtp.isPending || verifyOtp.isPending

  return (
    <div style={{ minHeight: '100vh', background: C.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      {/* Background Orbs */}
      <div style={{ position: 'fixed', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
        <div style={{ position: 'absolute', top: '-15%', left: '-10%', width: 600, height: 600, borderRadius: '50%', background: 'radial-gradient(circle,rgba(0,201,167,.12),transparent 75%)' }} />
        <div style={{ position: 'absolute', bottom: '-15%', right: '-5%', width: 500, height: 500, borderRadius: '50%', background: 'radial-gradient(circle,rgba(245,166,35,.08),transparent 75%)' }} />
      </div>

      <div style={{ width: '100%', maxWidth: 410, position: 'relative', animation: 'fadeUp .4s ease' }}>
        <div style={{ textAlign: 'center', marginBottom: 30 }}>
          <div style={{ width: 64, height: 64, borderRadius: 20, background: `linear-gradient(135deg,${C.teal},#007a63)`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 28, fontFamily: FD, fontWeight: 900, color: C.bg, marginBottom: 14 }}>𝕾</div>
          <div style={{ fontSize: 32, fontWeight: 900, color: C.text, fontFamily: FD, letterSpacing: '-.02em' }}>Susu</div>
          <p style={{ fontSize: 13, color: C.sub, marginTop: 4 }}>Access your savings group dashboard</p>
        </div>

        <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 24, padding: '30px 28px', boxShadow: '0 20px 40px rgba(0,0,0,.4)' }}>
          {/* Tabs */}
          <div style={{ display: 'flex', background: C.sf, borderRadius: 12, padding: 4, marginBottom: 24 }}>
            {(['login', 'signup', 'phone'] as const).map(t => (
              <button key={t} onClick={() => { setMode(t); setErr(''); setStep('input') }} style={{ flex: 1, padding: '9px 4px', border: 'none', borderRadius: 9, background: mode === t ? C.card : 'transparent', color: mode === t ? C.text : C.muted, fontSize: 13, fontWeight: 700, cursor: 'pointer', transition: 'all .2s', boxShadow: mode === t ? `0 2px 8px rgba(0,0,0,.3), 0 0 0 1px ${C.borderHi}` : '' }}>
                {t === 'phone' ? 'Phone' : t.charAt(0).toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>

          {mode !== 'phone' ? (
            <div style={{ animation: 'fadeIn .3s ease' }}>
              <h1 style={{ fontSize: 19, fontWeight: 900, color: C.text, fontFamily: FD, marginBottom: 6 }}>{mode === 'login' ? 'Welcome back' : 'Create an account'}</h1>
              <p style={{ fontSize: 13, color: C.sub, marginBottom: 20 }}>Secure access with your email address</p>

              {mode === 'signup' && (
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 11, color: C.sub, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 5, fontWeight: 700 }}>Full Name</div>
                  <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. John Doe" style={{ width: '100%', background: C.sf, border: `1.5px solid ${C.border}`, borderRadius: 10, padding: '11px 13px', color: C.text, fontSize: 14, outline: 'none' }} />
                </div>
              )}

              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 11, color: C.sub, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 5, fontWeight: 700 }}>Email Address</div>
                <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="john@example.com" style={{ width: '100%', background: C.sf, border: `1.5px solid ${C.border}`, borderRadius: 10, padding: '11px 13px', color: C.text, fontSize: 14, outline: 'none' }} />
              </div>

              <div style={{ marginBottom: 20 }}>
                <div style={{ fontSize: 11, color: C.sub, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 5, fontWeight: 700 }}>Password</div>
                <input type="password" value={password} onChange={e => setPassword(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleEmailAuth()} placeholder="••••••••" style={{ width: '100%', background: C.sf, border: `1.5px solid ${C.border}`, borderRadius: 10, padding: '11px 13px', color: C.text, fontSize: 14, outline: 'none' }} />
              </div>

              {err && <div style={{ color: C.red, fontSize: 12, marginBottom: 16, padding: '10px 14px', background: `${C.red}12`, borderRadius: 10, border: `1px solid ${C.red}22` }}>{err}</div>}

              <button onClick={handleEmailAuth} disabled={isPending || !email || !password} style={{ width: '100%', background: `linear-gradient(135deg,${C.teal},#009e85)`, color: C.bg, border: 'none', borderRadius: 11, padding: '12px 20px', fontSize: 14, fontWeight: 800, cursor: isPending || !email || !password ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, opacity: isPending || !email || !password ? 0.6 : 1, transition: 'transform .1s active:scale(0.98)', marginBottom: 16 }}>
                {isPending ? <Dots /> : mode === 'login' ? 'Sign In →' : 'Create Account →'}
              </button>

              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16, color: C.muted, fontSize: 11, textTransform: 'uppercase', letterSpacing: '.1em' }}>
                <div style={{ flex: 1, height: 1, background: C.border }} />
                <span>or</span>
                <div style={{ flex: 1, height: 1, background: C.border }} />
              </div>

              <button 
                onClick={() => googleLogin.mutate(getInviteCode())}
                disabled={isPending}
                style={{ width: '100%', background: C.sf, border: `1.5px solid ${C.border}`, borderRadius: 11, padding: '11px 20px', color: C.text, fontSize: 13.5, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, transition: 'background .2s' }}>
                <svg width="18" height="18" viewBox="0 0 24 24"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/></svg>
                Continue with Google
              </button>
            </div>
          ) : (
            <div style={{ animation: 'fadeIn .3s ease' }}>
              {step === 'input' ? (
                <>
                  <h1 style={{ fontSize: 19, fontWeight: 900, color: C.text, fontFamily: FD, marginBottom: 6 }}>Phone Authentication</h1>
                  <p style={{ fontSize: 13, color: C.sub, marginBottom: 20 }}>Sign in or verify your identity via SMS</p>
                  
                  {process.env.NEXT_PUBLIC_PHONE_AUTH_MAINTENANCE === 'true' ? (
                    <div style={{ background: `${C.orange}10`, border: `2px dashed ${C.orange}30`, borderRadius: 16, padding: '24px 20px', textAlign: 'center', marginBottom: 10 }}>
                      <div style={{ fontSize: 36, marginBottom: 12 }}>🛠️</div>
                      <div style={{ fontSize: 15, fontWeight: 800, color: C.text, marginBottom: 6 }}>Phone Auth Maintenance</div>
                      <p style={{ fontSize: 12.5, color: C.sub, lineHeight: 1.6, marginBottom: 20 }}>
                        SMS services are temporarily paused for maintenance. Please use **Email Login/Signup** to access the platform.
                      </p>
                      <button onClick={() => setMode('login')} style={{ width: '100%', background: C.sf, border: `1px solid ${C.border}`, borderRadius: 10, padding: '10px 16px', color: C.teal, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                        Switch to Email Auth
                      </button>
                    </div>
                  ) : (
                    <>
                      <div style={{ marginBottom: 14 }}>
                        <div style={{ fontSize: 11, color: C.sub, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 5, fontWeight: 700 }}>Country</div>
                        <div style={{ position: 'relative' }}>
                          <select value={cc} onChange={e => setCC(e.target.value)} style={{ width: '100%', background: C.sf, border: `1.5px solid ${C.border}`, borderRadius: 10, padding: '11px 13px', color: C.text, fontSize: 14, outline: 'none', appearance: 'none' }}>
                            {CCS.map(c => <option key={c.c} value={c.c}>{c.f} {c.n} ({c.c})</option>)}
                          </select>
                        </div>
                      </div>

                  <div style={{ marginBottom: 20 }}>
                    <div style={{ fontSize: 11, color: C.sub, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 5, fontWeight: 700 }}>Phone Number</div>
                    <div style={{ display: 'flex', alignItems: 'center', background: C.sf, border: `1.5px solid ${C.border}`, borderRadius: 10, overflow: 'hidden' }}>
                      <span style={{ padding: '0 12px', fontSize: 13, color: C.sub, borderRight: `1px solid ${C.border}`, lineHeight: '44px' }}>{cc}</span>
                      <input type="tel" value={phone} onChange={e => setPhone(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleSend()} placeholder="24 000 0000" style={{ flex: 1, background: 'transparent', border: 'none', padding: '11px 13px', color: C.text, fontSize: 14, outline: 'none' }} />
                    </div>
                  </div>

                  {err && <div style={{ color: C.red, fontSize: 12, marginBottom: 16, padding: '10px 14px', background: `${C.red}12`, borderRadius: 10, border: `1px solid ${C.red}22` }}>{err}</div>}

                  <button onClick={handleSend} disabled={isPending || !phone} style={{ width: '100%', background: `linear-gradient(135deg,${C.teal},#009e85)`, color: C.bg, border: 'none', borderRadius: 11, padding: '12px 20px', fontSize: 14, fontWeight: 800, cursor: isPending || !phone ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, opacity: isPending || !phone ? 0.6 : 1 }}>
                    {isPending ? <Dots /> : 'Send OTP Code →'}
                  </button>
                </>
              )}
            </>
          ) : (
                <>
                  <h1 style={{ fontSize: 19, fontWeight: 900, color: C.text, fontFamily: FD, marginBottom: 6 }}>Verify Number</h1>
                  <p style={{ fontSize: 13, color: C.sub, marginBottom: 22 }}>Code sent to <strong style={{ color: C.text }}>{cc} {phone}</strong></p>
                  
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginBottom: 24 }}>
                    {otp.map((d, i) => <input key={i} ref={el => { refs.current[i] = el }} value={d} onChange={e => handleOtpChange(e.target.value, i)} onKeyDown={e => handleKeyDown(e, i)} maxLength={1} type="text" inputMode="numeric"
                      style={{ width: 48, height: 58, textAlign: 'center', background: C.sf, border: `2px solid ${d ? C.teal : C.border}`, borderRadius: 14, color: C.text, fontSize: 24, fontWeight: 900, outline: 'none', fontFamily: FM, transition: 'all .2s', boxShadow: d ? `0 0 15px rgba(0,201,167,.25)` : '' }} />)}
                  </div>

                  {err && <div style={{ color: C.red, fontSize: 12, marginBottom: 16, padding: '10px 14px', background: `${C.red}12`, borderRadius: 10 }}>{err}</div>}

                  <button onClick={() => handleVerify()} disabled={isPending || otp.join('').length < 6} style={{ width: '100%', background: `linear-gradient(135deg,${C.teal},#009e85)`, color: C.bg, border: 'none', borderRadius: 11, padding: '12px 20px', fontSize: 14, fontWeight: 800, cursor: isPending || otp.join('').length < 6 ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, opacity: isPending || otp.join('').length < 6 ? 0.6 : 1 }}>
                    {isPending ? <Dots /> : 'Verify & Sign In'}
                  </button>
                  <div style={{ textAlign: 'center', marginTop: 18, fontSize: 12.5, color: C.sub }}>
                    {cd > 0 ? <span>Resend in <strong style={{ color: C.teal }}>{cd}s</strong></span> : <span onClick={handleSend} style={{ color: C.teal, cursor: 'pointer', fontWeight: 700 }}>Resend code</span>}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        
        <p style={{ textAlign: 'center', marginTop: 24, fontSize: 11, color: C.muted, textTransform: 'uppercase', letterSpacing: '.1em' }}>
          🛡️ Secure · End-to-End Encrypted · Susu v2.0
        </p>
      </div>

      <style jsx global>{`
        @keyframes pulse { 0%, 100% { opacity: 0.3; transform: scale(0.8); } 50% { opacity: 1; transform: scale(1.1); } }
        @keyframes fadeUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
      `}</style>
    </div>
  )
}
