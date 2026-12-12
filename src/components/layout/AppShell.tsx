'use client'
// src/components/layout/AppShell.tsx
import { useEffect, useState } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import Link from 'next/link'
import { useStore, useUnreadCount } from '@/store'
import { useProfile, useNotificationsQuery, useNotifRealtime, useUpdateProfile } from '@/hooks'
import { token } from '@/lib/api'
import { Avatar, NotificationPanel } from '@/components/ui'

const C = { bg:'#07090f', sf:'#0c0f1c', border:'#1e2a3a', teal:'#00c9a7', text:'#e8ecff', sub:'#7a8aaa', muted:'#2e3a4e' }
const FD = "'Playfair Display',Georgia,serif"
const NAV = [{ href:'/home', icon:'⌂', label:'Home' }, { href:'/groups', icon:'◈', label:'Groups' }, { href:'/profile', icon:'◉', label:'Profile' }]

import { APP_MODE, IS_DEV } from '@/lib/env'

export function AppShell({ children }: { children: React.ReactNode }) {
  const router   = useRouter()
  const pathname = usePathname()
  const { user, setBooting } = useStore()
  const unread   = useUnreadCount()
  const [notifOpen, setNotifOpen] = useState(false)

  const { isLoading } = useProfile()
  useNotificationsQuery()
  useNotifRealtime(user?.id ?? '')

  useEffect(() => { if (!isLoading) setBooting(false) }, [isLoading, setBooting])

  useEffect(() => { if (!token.get()) router.replace('/auth') }, [router])

  if (isLoading) return (
    <div style={{ minHeight:'100vh', background:C.bg, display:'flex', alignItems:'center', justifyContent:'center' }}>
      <div style={{ width:36, height:36, border:`3px solid ${C.muted}`, borderTop:`3px solid ${C.teal}`, borderRadius:'50%', animation:'spin .7s linear infinite' }} />
    </div>
  )

  if (!user) return null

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
      {user.name && !user.phone && <PhonePrompt />}
      
      {/* Dev Mode Badge */}
      {APP_MODE === 'development' && (
        <div style={{ position:'fixed', bottom:75, right:15, padding:'5px 12px', background:C.gold, color:'#1a0800', fontSize:10, fontWeight:900, borderRadius:20, zIndex:1000, boxShadow:'0 4px 12px rgba(0,0,0,.3)', pointerEvents:'none', letterSpacing:'.05em' }}>
          DEVELOPMENT MODE
        </div>
      )}

      {/* Top nav */}
      <header style={{ background:C.sf, borderBottom:`1px solid ${C.border}`, position:'sticky', top:0, zIndex:200 }}>
        <div style={{ maxWidth:960, margin:'0 auto', height:56, padding:'0 18px', display:'flex', alignItems:'center', justifyContent:'space-between' }}>
          <Link href="/home" style={{ display:'flex', alignItems:'center', gap:9 }}>
            <div style={{ width:32, height:32, borderRadius:9, background:`linear-gradient(145deg,${C.teal},#007a63)`, display:'flex', alignItems:'center', justifyContent:'center', fontSize:15, fontWeight:900, color:C.bg, fontFamily:FD, boxShadow:`0 4px 12px rgba(0,201,167,.38)` }}>𝕾</div>
            <span style={{ fontSize:18, fontWeight:900, letterSpacing:'-.03em', fontFamily:FD, color:C.text }}>Susu</span>
          </Link>
          <div style={{ display:'flex', alignItems:'center', gap:6 }}>
            <div style={{ position:'relative' }}>
              <button 
                onClick={() => setNotifOpen(p => !p)} 
                className={unread > 0 && !notifOpen ? 'animate-bell' : ''}
                style={{ width:36, height:36, background:'none', border:'none', color:C.sub, cursor:'pointer', fontSize:19, display:'flex', alignItems:'center', justifyContent:'center', borderRadius:8 }}>
                🔔
              </button>
              {unread > 0 && !notifOpen && <div style={{ position:'absolute', top:2, right:2, width:16, height:16, borderRadius:'50%', background:'#ff4d6d', fontSize:9, fontWeight:900, display:'flex', alignItems:'center', justifyContent:'center', color:'#fff', border:`2px solid ${C.sf}` }}>{Math.min(unread,9)}{unread>9?'+':''}</div>}
              {notifOpen && <NotificationPanel onClose={() => setNotifOpen(false)} />}
            </div>
            <Link href="/profile">
              <Avatar initials={(user.name ?? 'ME').slice(0,2).toUpperCase()} size={33} score={user.trustScore} premium={user.isPremium} src={user.avatarUrl ?? undefined} />
            </Link>
          </div>
        </div>
      </header>

      <main style={{ maxWidth:960, margin:'0 auto', paddingBottom:72 }}>{children}</main>

      {/* Bottom nav */}
      <nav style={{ position:'fixed', bottom:0, left:0, right:0, background:C.sf, borderTop:`1px solid ${C.border}`, display:'flex', zIndex:200, paddingBottom:'env(safe-area-inset-bottom,0)' }}>
        {NAV.map(n => {
          const active = pathname === n.href || (n.href !== '/home' && pathname.startsWith(n.href))
          return (
            <Link key={n.href} href={n.href} style={{ flex:1, textAlign:'center', padding:'9px 0 11px', display:'block' }}>
              <div style={{ fontSize:21, lineHeight:1, marginBottom:2, color:active?C.teal:C.muted, filter:active?`drop-shadow(0 0 7px ${C.teal})`:'none', transition:'all .2s' }}>{n.icon}</div>
              <div style={{ fontSize:10.5, fontWeight:700, color:active?C.teal:C.muted, transition:'color .2s' }}>{n.label}</div>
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
  const handleSubmit = () => { if (name.trim()) update({ name: name.trim() }) }

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(7,9,15,.95)', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:20, backdropFilter:'blur(10px)' }}>
      <div style={{ maxWidth:400, width:'100%', background:C.sf, border:`1px solid ${C.border}`, borderRadius:24, padding:32, textAlign:'center', animation:'fadeUp .4s ease' }}>
        <div style={{ fontSize:32, marginBottom:16 }}>👋</div>
        <h2 style={{ fontSize:22, fontWeight:900, color:C.text, fontFamily:FD, marginBottom:8 }}>Welcome to Susu</h2>
        <p style={{ fontSize:14, color:C.sub, marginBottom:24 }}>What should we call you? Your name will be visible to your group members.</p>
        <input 
          autoFocus 
          value={name} 
          onChange={e => setName(e.target.value)} 
          placeholder="Your full name" 
          onKeyDown={e => e.key==='Enter' && handleSubmit()}
          style={{ width:'100%', background:C.bg, border:`1.5px solid ${C.border}`, borderRadius:12, padding:'12px 16px', color:C.text, fontSize:15, outline: 'none', marginBottom:20 }} 
        />
        <button 
          onClick={handleSubmit} 
          disabled={isPending || !name.trim()}
          style={{ width:'100%', background:C.teal, color:C.bg, border:'none', borderRadius:12, padding:'14px', fontSize:15, fontWeight:800, cursor:'pointer', opacity:isPending||!name.trim()?.4:1 }}
        >
          {isPending ? 'Saving...' : 'Set Name →'}
        </button>
      </div>
    </div>
  )
}

function PhonePrompt() {
  const [val, setVal] = useState('')
  const { mutate: update, isPending } = useUpdateProfile()
  const handleSubmit = () => { if (val.trim()) update({ phone: val.trim() }) }

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(7,9,15,.95)', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:20, backdropFilter:'blur(10px)' }}>
      <div style={{ maxWidth:400, width:'100%', background:C.sf, border:`1px solid ${C.border}`, borderRadius:24, padding:32, textAlign:'center', animation:'fadeUp .4s ease' }}>
        <div style={{ fontSize:32, marginBottom:16 }}>📱</div>
        <h2 style={{ fontSize:22, fontWeight:900, color:C.text, fontFamily:FD, marginBottom:8 }}>Link your Phone</h2>
        <p style={{ fontSize:14, color:C.sub, marginBottom:24 }}>We need your phone number to process Mobile Money contributions and payouts.</p>
        <div style={{ display:'flex', alignItems:'center', background:C.bg, border:`1.5px solid ${C.border}`, borderRadius:12, overflow:'hidden', marginBottom:20 }}>
          <span style={{ padding:'0 12px', fontSize:14, color:C.sub, borderRight:`1px solid ${C.border}` }}>+233</span>
          <input 
            autoFocus 
            type="tel"
            value={val} 
            onChange={e => setVal(e.target.value)} 
            placeholder="240000000" 
            onKeyDown={e => e.key==='Enter' && handleSubmit()}
            style={{ flex:1, background:'transparent', border:'none', padding:'12px 16px', color:C.text, fontSize:15, outline: 'none' }} 
          />
        </div>
        <button 
          onClick={handleSubmit} 
          disabled={isPending || !val.trim()}
          style={{ width:'100%', background:C.teal, color:C.bg, border:'none', borderRadius:12, padding:'14px', fontSize:15, fontWeight:800, cursor:'pointer', opacity:isPending||!val.trim()?.4:1 }}
        >
          {isPending ? 'Verifying...' : 'Link Phone →'}
        </button>
        <p style={{ fontSize:11, color:C.muted, marginTop:16 }}>Providing a valid number ensures you receive payouts.</p>
      </div>
    </div>
  )
}
