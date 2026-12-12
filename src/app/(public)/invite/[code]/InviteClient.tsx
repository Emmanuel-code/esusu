'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useUser } from '@/store'
import { useMutation } from '@tanstack/react-query'
import { apiOk, apiErr } from '@/lib/api-helpers'
import { get, post, token } from '@/lib/api'
import { Spin } from '@/components/ui'
 
const C = { bg: '#07090f', card: '#111827', sf: '#0c0f1c', border: '#1e2a3a', teal: '#00c9a7', gold: '#f5a623', text: '#e8ecff', sub: '#7a8aaa', muted: '#2e3a4e', red: '#ff4d6d' }
const FD = "'Playfair Display',Georgia,serif"

export default function InviteClient({ group, activeCount, code }: { group: any, activeCount: number, code: string }) {
  const router = useRouter()
  const user = useUser()
  const [init, setInit] = useState(false)
  
  useEffect(() => { setInit(true) }, [])

  const joinMutation = useMutation({
    mutationFn: async () => post('/api/groups/join', { inviteCode: code }),
    onSuccess: (data: any) => router.push(`/groups/${data.group.id}`),
    onError: (e: any) => alert(e.message ?? 'Failed to join group')
  })

  const handleJoin = () => {
    if (!token.get()) {
      // User is not logged in! Redirect to auth and pass the invite code in URL
      router.push(`/auth?invite=${code}`)
      return
    }
    joinMutation.mutate()
  }

  const isFull = activeCount >= group.max_members
  const isActive = group.cycle_status === 'active'

  return (
    <div style={{ minHeight: '100vh', background: C.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ position: 'fixed', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
        <div style={{ position: 'absolute', top: '-10%', left: '50%', transform: 'translateX(-50%)', width: 600, height: 600, borderRadius: '50%', background: 'radial-gradient(circle,rgba(0,201,167,.06),transparent 70%)' }} />
      </div>
      
      <div style={{ width: '100%', maxWidth: 420, position: 'relative', animation: 'fadeUp .4s ease' }}>
        <div style={{ textAlign: 'center', marginBottom: 30 }}>
          <div style={{ width: 68, height: 68, borderRadius: 22, background: `linear-gradient(145deg,${C.teal},#007a63)`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 30, fontFamily: FD, fontWeight: 900, color: C.bg, marginBottom: 14, boxShadow: '0 8px 24px rgba(0,201,167,0.3)' }}>𝕾</div>
          <h1 style={{ fontSize: 24, fontWeight: 900, color: C.text, fontFamily: FD }}>You're Invited!</h1>
        </div>

        <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 24, padding: 32, textAlign: 'center', position: 'relative', overflow: 'hidden' }}>
          <div style={{ fontSize: 13, color: C.teal, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 16 }}>Group Invitation</div>
          <h2 style={{ fontSize: 28, fontWeight: 900, color: C.text, margin: '0 0 8px 0', fontFamily: FD }}>{group.name}</h2>
          
          <div style={{ display: 'flex', justifyContent: 'center', gap: 20, margin: '24px 0', padding: '20px 0', borderTop: `1px solid ${C.border}`, borderBottom: `1px solid ${C.border}` }}>
            <div>
              <div style={{ fontSize: 12, color: C.sub, textTransform: 'uppercase', fontWeight: 700, marginBottom: 4 }}>Contribution</div>
              <div style={{ fontSize: 18, color: C.text, fontWeight: 900 }}>GHS {group.amount}</div>
            </div>
            <div style={{ width: 1, background: C.border }} />
            <div>
              <div style={{ fontSize: 12, color: C.sub, textTransform: 'uppercase', fontWeight: 700, marginBottom: 4 }}>Frequency</div>
              <div style={{ fontSize: 18, color: C.text, fontWeight: 900, textTransform: 'capitalize' }}>{group.frequency}</div>
            </div>
          </div>

          <div style={{ fontSize: 14, color: C.sub, marginBottom: 30 }}>
            Spots filled: <strong style={{ color: C.text }}>{activeCount}</strong> / {group.max_members}
            {group.collateral > 0 && <span style={{ display: 'block', marginTop: 8 }}>Collateral required: <strong>GHS {group.collateral}</strong></span>}
          </div>

          {isActive ? (
            <div style={{ padding: 16, background: `${C.muted}40`, borderRadius: 12, color: C.sub, fontSize: 14, fontWeight: 600 }}>This group cycle has already started.</div>
          ) : isFull ? (
            <div style={{ padding: 16, background: `${C.red}15`, borderRadius: 12, color: C.red, fontSize: 14, fontWeight: 600 }}>This group is currently full.</div>
          ) : (
            <button 
              onClick={handleJoin}
              disabled={joinMutation.isPending || !init}
              style={{ width: '100%', background: `linear-gradient(135deg,${C.teal},#009e85)`, color: C.bg, border: 'none', borderRadius: 12, padding: '16px', fontSize: 16, fontWeight: 800, cursor: 'pointer', transition: 'transform 0.2s', boxShadow: '0 4px 12px rgba(0,201,167,0.3)' }}
            >
              {joinMutation.isPending ? <Spin size={20} /> : (init && !token.get() ? 'Sign in to Join' : `Join ${group.name}`)}
            </button>
          )}
        </div>
        
        <p style={{ textAlign: 'center', fontSize: 12, color: C.sub, marginTop: 24 }}>Susu • Community savings, reimagined</p>
      </div>
    </div>
  )
}
