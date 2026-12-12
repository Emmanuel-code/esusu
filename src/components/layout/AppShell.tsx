'use client'
// src/components/layout/AppShell.tsx
import { useEffect, useRef, useState } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import Link from 'next/link'
import { useStore, useUnreadCount } from '@/store'
import { useProfile, useNotificationsQuery, useNotifRealtime, useUpdateProfile, useSendOtp, useLinkPhone, useLogout, normalizeGhanaPhone, GHANA_CC, syncTokenFromCookie } from '@/hooks'
import { token } from '@/lib/api'
import { Avatar, NotificationPanel, ErrorState } from '@/components/ui'

const C = { bg:'#07090f', sf:'#0c0f1c', border:'#1e2a3a', teal:'#00c9a7', gold:'#f5a623', red:'#ff4d6d', text:'#e8ecff', sub:'#7a8aaa', muted:'#94a8cc' }
const FD = "'Playfair Display',Georgia,serif"
const NAV = [{ href:'/home', icon:'⌂', label:'Home' }, { href:'/groups', icon:'◈', label:'Groups' }, { href:'/profile', icon:'◉', label:'Profile' }]

import { APP_MODE, IS_DEV } from '@/lib/env'

export function AppShell({ children }: { children: React.ReactNode }) {
  const router   = useRouter()
  const pathname = usePathname()
  const { user, setBooting } = useStore()
  const unread   = useUnreadCount()
  const [notifOpen, setNotifOpen] = useState(false)
  const [phoneSkipped, setPhoneSkipped] = useState(() => typeof window !== 'undefined' && sessionStorage.getItem('susu_phone_skip') === '1')
  const logout = useLogout()

  const { isLoading, isError: profileError, error: profileErr, refetch: refetchProfile, isFetching: profileFetching } = useProfile()
  const { isError: notifError } = useNotificationsQuery()
  useNotifRealtime(user?.id ?? '')

  useEffect(() => { if (!isLoading) setBooting(false) }, [isLoading, setBooting])

  useEffect(() => { if (!syncTokenFromCookie()) router.replace('/auth') }, [router])

  if (isLoading) return (
    <div style={{ minHeight:'100vh', background:C.bg, display:'flex', alignItems:'center', justifyContent:'center' }}>
      <div style={{ width:36, height:36, border:`3px solid ${C.muted}`, borderTop:`3px solid ${C.teal}`, borderRadius:'50%', animation:'spin .7s linear infinite' }} />
    </div>
  )

  if (!user) return (
    <div style={{ minHeight:'100vh', background:C.bg, padding:'48px 18px' }}>
      <div style={{ maxWidth:520, margin:'0 auto' }}>
        <ErrorState title="Could not load your account"
          message={profileError && profileErr instanceof Error ? profileErr.message : 'Check your connection and try again. Your groups and payments have not been deleted.'}
          onRetry={() => refetchProfile()} retrying={profileFetching} />
        <button type="button" onClick={logout} style={{ width:'100%', minHeight:48, background:'none', border:`1.5px solid ${C.border}`, borderRadius:11, color:C.sub, fontSize:14.5, fontWeight:800, cursor:'pointer', fontFamily:'inherit' }}>Log out and sign in again</button>
      </div>
    </div>
  )

  return (
    <div style={{ minHeight:'100vh', background:C.bg }}>
      <style>{`
        @keyframes bell-shake {
          0%, 100% { transform: rotate(0deg); }
          25% { transform: rotate(15deg); }
          50% { transform: rotate(-15deg); }
          75% { transform: rotate(10deg); }
        }
        .animate-bell {
          animation: bell-shake 0.8s ease-in-out infinite alternate;
          color: #ff4d6d !important;
        }
      `}</style>
      {/* Name Prompt for new users */}
      {!user.name && <NamePrompt />}
      
      {/* Phone Prompt for social users missing phone */}
      {user.name && !user.phone && !phoneSkipped && <PhonePrompt onSkip={() => { sessionStorage.setItem('susu_phone_skip', '1'); setPhoneSkipped(true) }} />}
      
      {/* Dev Mode Badge */}
      {APP_MODE === 'development' && (
        <div style={{ position:'fixed', bottom:75, right:15, padding:'5px 12px', background:C.gold, color:'#1a0800', fontSize:10, fontWeight:900, borderRadius:20, zIndex:1000, boxShadow:'0 4px 12px rgba(0,0,0,.3)', pointerEvents:'none', letterSpacing:'.05em' }}>
          DEVELOPMENT MODE
        </div>
      )}

      {/* Top nav */}
      <header style={{ background:C.sf, borderBottom:`1px solid ${C.border}`, position:'sticky', top:0, zIndex:200 }}>
        <div style={{ maxWidth:960, margin:'0 auto', height:64, padding:'0 14px', display:'flex', alignItems:'center', justifyContent:'space-between' }}>
          <Link href="/home" style={{ display:'flex', alignItems:'center', gap:9 }}>
            <div style={{ width:32, height:32, borderRadius:9, background:`linear-gradient(145deg,${C.teal},#007a63)`, display:'flex', alignItems:'center', justifyContent:'center', fontSize:15, fontWeight:900, color:C.bg, fontFamily:FD, boxShadow:`0 4px 12px rgba(0,201,167,.38)` }}>𝕾</div>
            <span style={{ fontSize:18, fontWeight:900, letterSpacing:'-.03em', fontFamily:FD, color:C.text }}>Susu</span>
          </Link>
          <div style={{ display:'flex', alignItems:'center', gap:6 }}>
            <div style={{ position:'relative' }}>
              <button
                aria-label={notifError ? 'Notifications (could not refresh)' : unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
                aria-expanded={notifOpen}
                onClick={() => setNotifOpen(p => !p)} 
                className={unread > 0 && !notifOpen ? 'animate-bell' : ''}
                style={{ width:48, height:48, background:'none', border:'none', color:C.sub, cursor:'pointer', fontSize:21, display:'flex', alignItems:'center', justifyContent:'center', borderRadius:8 }}>
                🔔
              </button>
              {unread > 0 && !notifOpen && <div style={{ position:'absolute', top:2, right:2, width:16, height:16, borderRadius:'50%', background:'#ff4d6d', fontSize:9, fontWeight:900, display:'flex', alignItems:'center', justifyContent:'center', color:'#fff', border:`2px solid ${C.sf}` }}>{Math.min(unread,9)}{unread>9?'+':''}</div>}
              {notifOpen && <NotificationPanel onClose={() => setNotifOpen(false)} />}
            </div>
            <button onClick={logout} aria-label="Log out" title="Log out" style={{ height:48, padding:'0 14px', background:'none', border:`1px solid ${C.border}`, color:C.sub, cursor:'pointer', fontSize:14, fontWeight:800, borderRadius:10, fontFamily:'inherit' }}>Log out</button>
            <Link href="/profile" aria-label="Your profile" style={{ width:48, height:48, display:'flex', alignItems:'center', justifyContent:'center' }}>
              <Avatar initials={(user.name ?? 'ME').slice(0,2).toUpperCase()} size={40} score={user.trustScore} premium={user.isPremium} src={user.avatarUrl ?? undefined} />
            </Link>
          </div>
        </div>
      </header>

      <main style={{ maxWidth:960, margin:'0 auto', paddingBottom:24 }}>
        {profileError && <div role="alert" style={{ margin:'14px 18px 0', background:'#3d2800', border:'1px solid #f5a62355', borderRadius:12, padding:'12px 16px', fontSize:14, lineHeight:1.6, color:'#f5d9a0' }}>
          Showing your last loaded account — refreshing failed{profileErr instanceof Error ? ` (${profileErr.message})` : ''}. Balances may be out of date.{' '}
          <button type="button" onClick={() => refetchProfile()} style={{ background:'none', border:'none', color:C.teal, fontWeight:900, cursor:'pointer', fontFamily:'inherit', fontSize:14, padding:'8px 4px', minHeight:48 }}>Retry</button>
        </div>}
        {children}
        <footer style={{ padding:'18px 18px 96px', fontSize:13.5, lineHeight:1.7, color:C.muted, textAlign:'center' }}>
          <p style={{ margin:'0 0 8px' }}>eSusu is operated by Emmanuel Jimah Bakeri (Septnova), Ghana, and is <strong style={{ color:C.sub }}>not a bank</strong>. Money paid in is held in eSusu&apos;s pooled Paystack balance until it is paid out, refunded or applied to a debt — it is not a bank deposit and earns no interest.</p>
          <nav aria-label="Legal" style={{ display:'flex', justifyContent:'center', gap:2, flexWrap:'wrap' }}>
            {[['/rules','Rules'],['/terms','Terms'],['/privacy','Privacy'],['/support','Support']].map(([href,label]) => (
              <Link key={href} href={href} style={{ color:C.teal, fontWeight:700, fontSize:14, padding:'12px 10px', minHeight:48, display:'inline-flex', alignItems:'center' }}>{label}</Link>
            ))}
          </nav>
        </footer>
      </main>

      {/* Bottom nav */}
      <nav aria-label="Main" style={{ position:'fixed', bottom:0, left:0, right:0, background:C.sf, borderTop:`1px solid ${C.border}`, display:'flex', zIndex:200, paddingBottom:'env(safe-area-inset-bottom,0)' }}>
        {NAV.map(n => {
          const active = pathname === n.href || (n.href !== '/home' && pathname.startsWith(n.href))
          return (
            <Link key={n.href} href={n.href} aria-current={active ? 'page' : undefined} style={{ flex:1, textAlign:'center', padding:'10px 0 12px', minHeight:60, display:'block' }}>
              <div style={{ fontSize:24, lineHeight:1, marginBottom:3, color:active?C.teal:C.muted, filter:active?`drop-shadow(0 0 7px ${C.teal})`:'none', transition:'all .2s' }}>{n.icon}</div>
              <div style={{ fontSize:13, fontWeight:800, color:active?C.teal:C.muted, transition:'color .2s' }}>{n.label}</div>
            </Link>
          )
        })}
      </nav>

      {notifOpen && <div style={{ position:'fixed', inset:0, zIndex:150 }} onClick={() => setNotifOpen(false)} />}
    </div>
  )
}

function NamePrompt() {
  const [name, setName] = useState('')
  const { mutate: update, isPending } = useUpdateProfile()
  const logout = useLogout()
  const handleSubmit = () => { if (name.trim()) update({ name: name.trim() }) }

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(7,9,15,.95)', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:20, backdropFilter:'blur(10px)' }}>
      <div role="dialog" aria-modal="true" aria-label="Set your name" style={{ maxWidth:400, width:'100%', background:C.sf, border:`1px solid ${C.border}`, borderRadius:24, padding:32, textAlign:'center', animation:'fadeUp .4s ease' }}>
        <div style={{ fontSize:32, marginBottom:16 }} aria-hidden="true">👋</div>
        <h2 style={{ fontSize:22, fontWeight:900, color:C.text, fontFamily:FD, marginBottom:8 }}>Welcome to Susu</h2>
        <p style={{ fontSize:14, color:C.sub, marginBottom:24 }}>What should we call you? Your name will be visible to your group members.</p>
        <label htmlFor="prompt-name" style={{ display:'block', textAlign:'left', fontSize:11, color:C.sub, textTransform:'uppercase', letterSpacing:'.07em', marginBottom:5, fontWeight:700 }}>Full name</label>
        <input
          id="prompt-name"
          autoFocus
          autoComplete="name"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Your full name"
          onKeyDown={e => e.key==='Enter' && handleSubmit()}
          style={{ width:'100%', background:C.bg, border:`1.5px solid ${C.border}`, borderRadius:12, padding:'12px 16px', color:C.text, fontSize:16, outline: 'none', marginBottom:20 }}
        />
        <button
          onClick={handleSubmit}
          disabled={isPending || !name.trim()}
          style={{ width:'100%', background:C.teal, color:C.bg, border:'none', borderRadius:12, padding:'14px', minHeight:52, fontSize:15, fontWeight:800, cursor:'pointer', opacity:isPending||!name.trim()?.4:1, fontFamily:'inherit' }}
        >
          {isPending ? 'Saving...' : 'Set Name →'}
        </button>
        <button onClick={logout} style={{ marginTop:8, minHeight:48, padding:'12px', background:'none', border:'none', color:C.muted, cursor:'pointer', fontSize:14, fontWeight:800, fontFamily:'inherit' }}>Log out instead</button>
      </div>
    </div>
  )
}

function PhonePrompt({ onSkip }: { onSkip(): void }) {
  const [val, setVal] = useState('')
  const [step, setStep] = useState<'phone' | 'otp'>('phone')
  const [otp, setOtp] = useState(Array(6).fill(''))
  const [err, setErr] = useState('')
  const refs = useRef<(HTMLInputElement | null)[]>([])
  const sendOtp = useSendOtp()
  const linkPhone = useLinkPhone()
  const logout = useLogout()
  const national = normalizeGhanaPhone(val)

  const handleSend = async () => {
    if (!national) { setErr('Enter a valid Ghana number, e.g. 024 000 0000'); return }
    setErr('')
    const { error } = await sendOtp.mutateAsync({ phone: national, cc: GHANA_CC })
    if (error) { setErr(String(error)); return }
    setStep('otp'); setOtp(Array(6).fill('')); setTimeout(() => refs.current[0]?.focus(), 120)
  }
  const handleVerify = async (digits = otp) => {
    if (!national || digits.join('').length < 6) { setErr('Enter the 6-digit SMS code'); return }
    setErr('')
    const res = await linkPhone.mutateAsync({ phone: national, cc: GHANA_CC, code: digits.join('') })
    if (res.error) setErr(String(res.error))
    // On success the profile updates with the phone and this prompt unmounts.
  }
  const fillOtp = (raw: string, start = 0) => {
    const digits = raw.replace(/\D/g, '').slice(0, 6 - start)
    if (!digits) return
    const n = [...otp]
    digits.split('').forEach((d, k) => { n[start + k] = d })
    setOtp(n); setErr('')
    refs.current[Math.min(5, start + digits.length)]?.focus()
    if (n.every(x => x)) setTimeout(() => handleVerify(n), 80)
  }

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(7,9,15,.95)', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:20, backdropFilter:'blur(10px)' }}>
      <div role="dialog" aria-modal="true" aria-label="Link your phone" style={{ maxWidth:400, width:'100%', background:C.sf, border:`1px solid ${C.border}`, borderRadius:24, padding:32, textAlign:'center', animation:'fadeUp .4s ease' }}>
        <div style={{ fontSize:32, marginBottom:16 }} aria-hidden="true">📱</div>
        <h2 style={{ fontSize:22, fontWeight:900, color:C.text, fontFamily:FD, marginBottom:8 }}>Link your Phone</h2>
        <p style={{ fontSize:14, color:C.sub, marginBottom:24 }}>We check your Ghana number with an SMS code before Mobile Money contributions and payouts. You can skip this for now and link it later from a group or your profile.</p>
        {step === 'phone' ? (<>
          <label htmlFor="prompt-phone" style={{ display:'block', textAlign:'left', fontSize:11, color:C.sub, textTransform:'uppercase', letterSpacing:'.07em', marginBottom:5, fontWeight:700 }}>Ghana phone number</label>
          <div style={{ display:'flex', alignItems:'center', background:C.bg, border:`1.5px solid ${C.border}`, borderRadius:12, overflow:'hidden', marginBottom:16 }}>
            <span style={{ padding:'0 12px', fontSize:14, color:C.sub, borderRight:`1px solid ${C.border}` }}>+233</span>
            <input
              id="prompt-phone"
              autoFocus
              type="tel"
              autoComplete="tel"
              value={val}
              onChange={e => setVal(e.target.value)}
              placeholder="024 000 0000"
              onKeyDown={e => e.key==='Enter' && handleSend()}
              style={{ flex:1, background:'transparent', border:'none', padding:'12px 16px', color:C.text, fontSize:16, outline: 'none', minWidth:0 }}
            />
          </div>
          {err && <div role="alert" style={{ color:C.red, fontSize:12.5, marginBottom:14 }}>{err}</div>}
          <button
            onClick={handleSend}
            disabled={sendOtp.isPending || !val.trim()}
            style={{ width:'100%', background:C.teal, color:C.bg, border:'none', borderRadius:12, padding:'14px', minHeight:52, fontSize:15, fontWeight:800, cursor:'pointer', opacity:sendOtp.isPending||!val.trim()?.4:1, fontFamily:'inherit' }}
          >
            {sendOtp.isPending ? 'Sending SMS code…' : 'Text me an SMS code →'}
          </button>
        </>) : (<>
          <p style={{ fontSize:13, color:C.sub, marginBottom:16 }}>Enter the 6-digit SMS code sent to <strong style={{ color:C.text }}>+233 {national}</strong></p>
          <div style={{ display:'flex', gap:8, justifyContent:'center', marginBottom:16 }}>
            {otp.map((d, i) => <input key={i} ref={el => { refs.current[i] = el }} value={d} aria-label={`Code digit ${i + 1}`}
              onChange={e => fillOtp(e.target.value, i)}
              onPaste={e => { e.preventDefault(); fillOtp(e.clipboardData.getData('text'), 0) }}
              onKeyDown={e => { if (e.key === 'Backspace' && !otp[i] && i > 0) refs.current[i - 1]?.focus() }}
              autoComplete={i === 0 ? 'one-time-code' : 'off'} maxLength={6} type="text" inputMode="numeric"
              style={{ width:48, height:56, textAlign:'center', background:C.bg, border:`2px solid ${d ? C.teal : C.border}`, borderRadius:10, color:C.text, fontSize:20, fontWeight:900, outline:'none' }} />)}
          </div>
          {err && <div role="alert" style={{ color:C.red, fontSize:12.5, marginBottom:14 }}>{err}</div>}
          <button
            onClick={() => handleVerify()}
            disabled={linkPhone.isPending || otp.join('').length < 6}
            style={{ width:'100%', background:C.teal, color:C.bg, border:'none', borderRadius:12, padding:'14px', minHeight:52, fontSize:15, fontWeight:800, cursor:'pointer', opacity:linkPhone.isPending||otp.join('').length<6?.4:1, fontFamily:'inherit' }}
          >
            {linkPhone.isPending ? 'Verifying…' : 'Verify & Link Phone'}
          </button>
        </>)}
        <div style={{ display:'flex', justifyContent:'center', gap:18, marginTop:16 }}>
          <button onClick={onSkip} style={{ minHeight:48, padding:'12px', background:'none', border:'none', color:C.muted, cursor:'pointer', fontSize:14, fontWeight:800, fontFamily:'inherit' }}>Skip for now</button>
          <button onClick={logout} style={{ minHeight:48, padding:'12px', background:'none', border:'none', color:C.muted, cursor:'pointer', fontSize:14, fontWeight:800, fontFamily:'inherit' }}>Log out</button>
        </div>
      </div>
    </div>
  )
}
