'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'

const C = { bg: '#07090f', card: '#111827', sf: '#0c0f1c', border: '#1e2a3a', teal: '#00c9a7', text: '#e8ecff', sub: '#a7b6d3', red: '#ff4d6d' }

export default function ResetPasswordPage() {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [err, setErr] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    // Supabase recovery link establishes a session (code or hash tokens).
    const sb = createClient()
    sb.auth.getSession().then(({ data }) => setReady(!!data.session))
    const { data: sub } = sb.auth.onAuthStateChange((_e, session) => setReady(!!session))
    return () => sub.subscription.unsubscribe()
  }, [])

  const submit = async () => {
    setErr(''); setNotice('')
    if (password.length < 8) { setErr('Use a password of at least 8 characters'); return }
    if (password !== confirm) { setErr('Passwords do not match'); return }
    setBusy(true)
    const sb = createClient()
    const { error } = await sb.auth.updateUser({ password })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setNotice('Password updated. Redirecting to sign in…')
    await sb.auth.signOut()
    setTimeout(() => router.replace('/auth'), 1200)
  }

  const input = { width: '100%', background: C.sf, border: `1.5px solid ${C.border}`, borderRadius: 10, padding: '11px 13px', color: C.text, fontSize: 16, outline: 'none' } as const
  const label = { display: 'block', fontSize: 11, color: C.sub, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 5, fontWeight: 700 } as const

  return (
    <main style={{ minHeight: '100vh', background: C.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ width: '100%', maxWidth: 410, background: C.card, border: `1px solid ${C.border}`, borderRadius: 24, padding: '30px 28px' }}>
        <h1 style={{ fontSize: 21, fontWeight: 900, color: C.text, marginBottom: 8 }}>Set a new password</h1>
        {!ready ? (
          <>
            <p style={{ fontSize: 13.5, color: C.sub, lineHeight: 1.65, marginBottom: 16 }}>
              This page works from the password reset link sent to your email. If you opened it directly, or the link has expired, request a fresh one from the sign-in screen.
            </p>
            <button onClick={() => router.replace('/auth')} style={{ width: '100%', background: C.teal, color: C.bg, border: 'none', borderRadius: 11, padding: '12px 20px', fontSize: 14, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}>Go to sign in</button>
          </>
        ) : (
          <>
            <div style={{ marginBottom: 14 }}>
              <label htmlFor="new-password" style={label}>New password</label>
              <input id="new-password" type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} style={input} />
            </div>
            <div style={{ marginBottom: 18 }}>
              <label htmlFor="confirm-password" style={label}>Confirm password</label>
              <input id="confirm-password" type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} onKeyDown={e => e.key === 'Enter' && submit()} style={input} />
            </div>
            {err && <div role="alert" style={{ color: C.red, fontSize: 12.5, marginBottom: 14 }}>{err}</div>}
            {notice && <div role="status" style={{ color: C.teal, fontSize: 12.5, marginBottom: 14 }}>{notice}</div>}
            <button onClick={submit} disabled={busy} style={{ width: '100%', background: C.teal, color: C.bg, border: 'none', borderRadius: 11, padding: '12px 20px', fontSize: 14, fontWeight: 800, cursor: 'pointer', opacity: busy ? 0.6 : 1, fontFamily: 'inherit' }}>
              {busy ? 'Updating…' : 'Update password'}
            </button>
          </>
        )}
      </div>
    </main>
  )
}
