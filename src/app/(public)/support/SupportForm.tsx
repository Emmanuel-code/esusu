'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useStore } from '@/store'

const input: React.CSSProperties = {
  width: '100%', background: '#0b1220', border: '1.5px solid #1e2a3a',
  borderRadius: 10, padding: '13px', color: '#e8ecff', fontSize: 16,
  outline: 'none', margin: '6px 0 14px', boxSizing: 'border-box', minHeight: 48,
}
const label: React.CSSProperties = { display: 'block', fontSize: 14, fontWeight: 700, color: '#e8ecff' }
const FREEZE_KINDS = ['death', 'incapacity', 'dispute']

type GroupOpt = { id: string; name: string }

export default function SupportForm() {
  const user = useStore(s => s.user)
  const storeGroups = useStore(s => s.groups)
  const [kind, setKind] = useState('support')
  const [contact, setContact] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [groupId, setGroupId] = useState('')
  const [groups, setGroups] = useState<GroupOpt[]>([])
  const [signedIn, setSignedIn] = useState(false)
  const [groupsState, setGroupsState] = useState<'idle' | 'loading' | 'error'>('idle')
  const [err, setErr] = useState('')
  const [done, setDone] = useState<{ caseId: string; frozen: boolean; message: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!contact && user) setContact(user.phone ?? user.email ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  useEffect(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('susu_token') : null
    setSignedIn(!!token)
    if (storeGroups.length) setGroups(storeGroups.map(g => ({ id: g.id, name: g.name })))
    if (!token) return
    let cancelled = false
    setGroupsState('loading')
    fetch('/api/groups', { headers: { Authorization: `Bearer ${token}` } })
      .then(async r => {
        const j = await r.json().catch(() => null)
        if (cancelled) return
        if (!r.ok || !Array.isArray(j?.data)) { setGroupsState('error'); return }
        setGroups(j.data.filter((g: any) => g?.id).map((g: any) => ({ id: g.id, name: g.name ?? 'Group' })))
        setGroupsState('idle')
      })
      .catch(() => { if (!cancelled) setGroupsState('error') })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const needsGroup = FREEZE_KINDS.includes(kind)

  const submit = async () => {
    setErr(''); setDone(null)
    if (contact.trim().length < 5) { setErr('Enter the phone number or email we should reply to.'); return }
    if (subject.trim().length < 3) { setErr('Add a short subject.'); return }
    if (body.trim().length < 10) { setErr('Tell us a bit more (at least a sentence) so support can act.'); return }
    if (needsGroup && signedIn && groups.length > 0 && !groupId) {
      setErr('Pick the group below — that is what freezes it while support reviews.'); return
    }
    setBusy(true)
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('susu_token') : null
      const r = await fetch('/api/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          kind, contact: contact.trim(), subject: subject.trim(), body: body.trim(),
          ...(groupId ? { groupId } : {}),
        }),
      })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.data?.caseId) {
        setErr(j?.error ?? 'Failed to send. Your case was NOT recorded — please try again.')
      } else {
        setDone({ caseId: String(j.data.caseId), frozen: !!j.data.frozen, message: String(j.data.message ?? 'Case recorded.') })
        setSubject(''); setBody('')
      }
    } catch { setErr('Network error. Your case was NOT recorded — check your connection and try again.') }
    setBusy(false)
  }

  return (
    <div>
      <label style={label}>What is this about?
        <select aria-label="Case type" value={kind} onChange={e => setKind(e.target.value)} style={input}>
          <option value="support">General support</option>
          <option value="payment">Payment problem</option>
          <option value="dispute">Group dispute</option>
          <option value="death">Death of a member</option>
          <option value="incapacity">Member incapacitated</option>
          <option value="data">My data / deletion</option>
        </select>
      </label>

      {needsGroup && (
        <div style={{ background: '#1a1000', border: '1px solid rgba(245,166,35,.35)', borderRadius: 12, padding: '14px 16px', marginBottom: 14 }}>
          <p style={{ fontSize: 14.5, lineHeight: 1.65, margin: '0 0 10px', color: '#e8ecff' }}>
            <strong>Pick the group.</strong> When a signed-in member of the group sends this case with the
            group picked, the group is <strong>frozen straight away</strong> while support reviews — no
            payout, security-money seizure or guarantor charge runs in the meantime.
          </p>
          {signedIn && groups.length > 0 && (
            <label style={label}>Your group
              <select aria-label="Your group" value={groupId} onChange={e => setGroupId(e.target.value)} style={{ ...input, marginBottom: 4 }}>
                <option value="">Choose the group…</option>
                {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </label>
          )}
          {signedIn && groupsState === 'loading' && groups.length === 0 && (
            <p style={{ fontSize: 14, margin: 0 }}>Loading your groups…</p>
          )}
          {signedIn && groupsState === 'error' && groups.length === 0 && (
            <p style={{ fontSize: 14, lineHeight: 1.65, margin: 0 }}>
              We could not load your groups (you may be offline). You can still send the case — write the
              exact group name in the subject — but the automatic freeze needs the group picked, so try
              again when your connection is back if you can.
            </p>
          )}
          {signedIn && groupsState === 'idle' && groups.length === 0 && (
            <p style={{ fontSize: 14, lineHeight: 1.65, margin: 0 }}>
              No groups were found on this account. Write the exact group name in the subject and support
              will find it manually — the automatic freeze only works for a group you belong to.
            </p>
          )}
          {!signedIn && (
            <p style={{ fontSize: 14, lineHeight: 1.65, margin: 0 }}>
              You are not signed in. <Link href="/auth" style={{ color: '#00c9a7', fontWeight: 800 }}>Sign in first</Link> if
              you are a member of the group, so you can pick it and freeze it straight away. If you cannot
              sign in (for example, you are family), send the case anyway with the group name and the
              member&apos;s name — support will freeze it after checking.
            </p>
          )}
        </div>
      )}

      {!needsGroup && signedIn && groups.length > 0 && (
        <label style={label}>Group this is about (optional)
          <select aria-label="Group (optional)" value={groupId} onChange={e => setGroupId(e.target.value)} style={input}>
            <option value="">No specific group</option>
            {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
      )}

      <label style={label}>Your phone or email (so we can reply)
        <input aria-label="Your phone or email" placeholder="024 000 0000 or you@example.com"
          value={contact} onChange={e => setContact(e.target.value)} style={input} autoComplete="email" />
      </label>
      <label style={label}>Subject
        <input aria-label="Subject" placeholder="Group name + payment reference if any"
          value={subject} onChange={e => setSubject(e.target.value)} style={input} />
      </label>
      <label style={label}>What happened?
        <textarea aria-label="Details" placeholder="Include names, amounts, dates and payment references."
          value={body} onChange={e => setBody(e.target.value)} rows={5} style={{ ...input, minHeight: 120 }} />
      </label>

      {err && <p role="alert" style={{ color: '#ff4d6d', fontSize: 14.5, lineHeight: 1.6, margin: '0 0 14px' }}>{err}</p>}

      <button type="button" onClick={submit} disabled={busy}
        style={{ background: '#00c9a7', color: '#04241d', fontWeight: 900, border: 0, minHeight: 52,
          borderRadius: 11, padding: '14px 24px', fontSize: 16, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1, fontFamily: 'inherit' }}>
        {busy ? 'Sending…' : 'Send to support'}
      </button>

      {done && (
        <div role="status" style={{ marginTop: 18, background: '#052e1a', border: '1px solid #22d17a55', borderRadius: 12, padding: '16px 18px' }}>
          <div style={{ fontSize: 16, fontWeight: 900, color: '#e8ecff', marginBottom: 6 }}>Case recorded ✓</div>
          <div style={{ fontSize: 14.5, lineHeight: 1.7 }}>
            Your case number is{' '}
            <strong style={{ fontFamily: "'JetBrains Mono',monospace", wordBreak: 'break-all' }}>{done.caseId}</strong>.
            Keep it and quote it if you follow up.
          </div>
          <div style={{ fontSize: 14.5, lineHeight: 1.7, marginTop: 6 }}>{done.message}</div>
          <div style={{ fontSize: 14.5, lineHeight: 1.7, marginTop: 6 }}>
            Support will reply to <strong>{contact}</strong>. We aim to reply within 2 working days;
            death, incapacity and dispute cases are reviewed first{done.frozen ? ', and your group is already frozen' : ''}.
            If money is at risk right now, do not pay again while you wait.
          </div>
        </div>
      )}
    </div>
  )
}
