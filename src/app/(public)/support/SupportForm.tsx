'use client'
import { useState } from 'react'

const input: React.CSSProperties = {
  width: '100%', background: '#0b1220', border: '1.5px solid #1e2a3a',
  borderRadius: 10, padding: '11px 13px', color: '#e8ecff', fontSize: 15,
  outline: 'none', marginBottom: 10, boxSizing: 'border-box',
}

export default function SupportForm() {
  const [kind, setKind] = useState('support')
  const [contact, setContact] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    setBusy(true); setMsg('')
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('susu_token') : null
      const r = await fetch('/api/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ kind, contact, subject, body }),
      })
      const j = await r.json().catch(() => null)
      if (!r.ok) setMsg(j?.error ?? 'Failed to send. Please try again.')
      else { setMsg(j?.data?.message ?? 'Case recorded.'); setSubject(''); setBody('') }
    } catch { setMsg('Network error. Please try again.') }
    setBusy(false)
  }

  return (
    <div>
      <label>What is this about?
        <select aria-label="Case type" value={kind} onChange={e => setKind(e.target.value)} style={input}>
          <option value="support">General support</option>
          <option value="payment">Payment problem</option>
          <option value="dispute">Group dispute</option>
          <option value="death">Death of a member</option>
          <option value="incapacity">Member incapacitated</option>
          <option value="data">My data / deletion</option>
        </select>
      </label>
      <input aria-label="Your phone or email" placeholder="Your phone or email (so we can reply)"
        value={contact} onChange={e => setContact(e.target.value)} style={input} />
      <input aria-label="Subject" placeholder="Subject (group name + payment reference if any)"
        value={subject} onChange={e => setSubject(e.target.value)} style={input} />
      <textarea aria-label="Details" placeholder="What happened? Include amounts, dates and references."
        value={body} onChange={e => setBody(e.target.value)} rows={5} style={input} />
      <button onClick={submit} disabled={busy}
        style={{ background: '#00c9a7', color: '#04241d', fontWeight: 800, border: 0,
          borderRadius: 10, padding: '12px 20px', fontSize: 15, cursor: 'pointer' }}>
        {busy ? 'Sending…' : 'Send to support'}
      </button>
      {msg && <p role="status" style={{ marginTop: 12 }}>{msg}</p>}
    </div>
  )
}
