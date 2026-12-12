'use client'
import { useEffect, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { useJoinByCode, useProfile } from '@/hooks'
import { useStore, useUser } from '@/store'
import { Btn, Spinner, Tag, Card } from '@/components/ui'

const C = {
  teal: '#00c9a7',
  gold: '#f5a623',
  text: '#e8ecff',
  sub: '#7a8aaa',
  bg: '#07090f',
  card: '#111827',
  border: '#1e2a3a'
} 

const FD = "'Playfair Display',Georgia,serif"

export default function JoinPage() {
  const { code } = useParams()
  const router = useRouter()
  const user = useUser()
  const { mutate: join, isPending } = useJoinByCode()
  const { isLoading: loadingProfile } = useProfile()
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!loadingProfile && user && code) {
      // Auto-join if user is logged in
      join(code as string, {
        onSuccess: (res: any) => {
          if (res.data?.group?.id) {
            router.push(`/groups/${res.data.group.id}`)
          } else {
            router.push('/home')
          }
        },
        onError: (err: any) => {
          setError(err.message || 'Failed to join group. The code might be invalid or expired.')
        }
      })
    }
  }, [user, code, loadingProfile, join, router])

  if (loadingProfile || (user && isPending)) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: C.bg, color: C.text }}>
        <div style={{ marginBottom: 20 }}>
          <div style={{ width: 40, height: 40, border: `3px solid ${C.border}`, borderTop: `3px solid ${C.teal}`, borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
        </div>
        <div style={{ fontSize: 16, fontWeight: 600, fontFamily: FD }}>Joining Susu group...</div>
        <style dangerouslySetInnerHTML={{ __html: `
          @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
        `}} />
      </div>
    )
  }

  if (!user && !loadingProfile) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: C.bg, padding: 20 }}>
        <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 24, padding: '40px 30px', maxWidth: 400, width: '100%', textAlign: 'center', boxShadow: '0 20px 50px rgba(0,0,0,0.5)' }}>
          <div style={{ fontSize: 50, marginBottom: 20 }}>🧧</div>
          <h1 style={{ fontSize: 24, fontWeight: 900, color: C.text, fontFamily: FD, marginBottom: 12 }}>You've been invited!</h1>
          <p style={{ fontSize: 14, color: C.sub, lineHeight: 1.6, marginBottom: 30 }}>
            Someone invited you to join their Susu savings group. Sign in or create an account to accept the invitation and start saving together.
          </p>
          <div style={{ padding: '12px', background: `${C.teal}10`, border: `1px dashed ${C.teal}50`, borderRadius: 12, marginBottom: 30 }}>
            <div style={{ fontSize: 10, color: C.teal, textTransform: 'uppercase', letterSpacing: '.1em', marginBottom: 4 }}>Invite Code</div>
            <div style={{ fontSize: 20, fontWeight: 900, color: C.teal, letterSpacing: '.2em' }}>{code}</div>
          </div>
          <Btn full onClick={() => router.push(`/auth?returnTo=/join/${code}`)}>Get Started</Btn>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: C.bg, padding: 20 }}>
        <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 24, padding: '40px 30px', maxWidth: 400, width: '100%', textAlign: 'center' }}>
          <div style={{ fontSize: 50, marginBottom: 20 }}>⚠️</div>
          <h1 style={{ fontSize: 22, fontWeight: 900, color: C.text, fontFamily: FD, marginBottom: 12 }}>Invalid Invite</h1>
          <p style={{ fontSize: 14, color: C.sub, lineHeight: 1.6, marginBottom: 30 }}>{error}</p>
          <Btn full v="ghost" onClick={() => router.push('/home')}>Back to Dashboard</Btn>
        </div>
      </div>
    )
  }

  return null
}
