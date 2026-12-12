'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useJoinByCode, syncTokenFromCookie } from '@/hooks'
import { Btn } from '@/components/ui'
import Link from 'next/link'
import { groupRulesSnapshot, CURRENT_RULES_VERSION } from '@/lib/failsafe'

const C = { bg: '#07090f', card: '#111827', sf: '#0c0f1c', border: '#1e2a3a', teal: '#00c9a7', gold: '#f5a623', text: '#e8ecff', sub: '#7a8aaa', red: '#ff4d6d' }
const FD = "'Playfair Display',Georgia,serif"
const fmts = (n: number) => `GH₵ ${Number(n).toLocaleString('en-GH', { maximumFractionDigits: 2 })}`

export interface JoinGroupInfo {
  name: string; amount: number; frequency: string; collateral: number
  max_members: number; cycle_status: string
  late_fee?: number; grace_days?: number; platform_fee_percent?: number
  rules_version?: number; pay_before_join?: boolean; guarantor_required?: boolean
  early_withdrawal_allowed?: boolean; early_withdrawal_fee_percent?: number
  new_member_collect_last?: boolean; trusted_circle?: boolean
}

export default function JoinClient({ group, activeCount, code }: { group: JoinGroupInfo; activeCount: number; code: string }) {
  const router = useRouter()
  const join = useJoinByCode()
  const [confirm, setConfirm] = useState(false)
  const [err, setErr] = useState('')
  const [init] = useState(() => typeof window !== 'undefined')
  const loggedIn = init && !!syncTokenFromCookie()
  const isFull = activeCount >= group.max_members
  const isActive = group.cycle_status !== 'filling'
  const pot = group.amount * Math.max(0, group.max_members - 1)
  const rules = groupRulesSnapshot({
    name: group.name, amount: group.amount, frequency: group.frequency,
    maxMembers: group.max_members, collateral: group.collateral,
    lateFee: group.late_fee ?? 0, graceDays: group.grace_days ?? 5,
    platformFeePercent: group.platform_fee_percent,
    payBeforeJoin: group.pay_before_join, guarantorRequired: group.guarantor_required,
    earlyWithdrawalAllowed: group.early_withdrawal_allowed,
    earlyWithdrawalFeePercent: group.early_withdrawal_fee_percent,
    newMemberCollectLast: group.new_member_collect_last,
    trustedCircle: group.trusted_circle, rulesVersion: group.rules_version,
  })

  const handleJoin = async () => {
    setErr('')
    try {
      const res: any = await join.mutateAsync({ code, acceptedRulesVersion: rules.rulesVersion })
      const gid = res?.data?.group?.id
      router.push(gid ? `/groups/${gid}` : '/home')
    } catch (e: any) {
      setErr(e?.message || 'Failed to join group. The code may be invalid or the group full.')
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: C.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ width: '100%', maxWidth: 440 }}>
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <div style={{ width: 64, height: 64, borderRadius: 20, background: `linear-gradient(145deg,${C.teal},#007a63)`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 28, fontFamily: FD, fontWeight: 900, color: C.bg, marginBottom: 12 }} aria-hidden="true">𝕾</div>
          <h1 style={{ fontSize: 24, fontWeight: 900, color: C.text, fontFamily: FD, margin: 0 }}>You&apos;re invited to a Susu group</h1>
        </div>
        <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 24, padding: 28 }}>
          <h2 style={{ fontSize: 26, fontWeight: 900, color: C.text, margin: '0 0 16px', fontFamily: FD, textAlign: 'center' }}>{group.name}</h2>
          <dl style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, margin: '0 0 18px', padding: '16px 0', borderTop: `1px solid ${C.border}`, borderBottom: `1px solid ${C.border}` }}>
            {[
              ['Contribution', `${fmts(group.amount)} / ${group.frequency}`],
              ['Pot per round', fmts(pot)],
              ['Members', `${activeCount} / ${group.max_members} joined`],
              ['Collateral', group.collateral > 0 ? fmts(group.collateral) : 'None'],
            ].map(([k, v]) => (
              <div key={k} style={{ textAlign: 'center' }}>
                <dt style={{ fontSize: 11, color: C.sub, textTransform: 'uppercase', fontWeight: 700, marginBottom: 4 }}>{k}</dt>
                <dd style={{ fontSize: 16, color: C.text, fontWeight: 900, margin: 0 }}>{v}</dd>
              </div>
            ))}
          </dl>
          <div style={{ textAlign: 'left', background: C.sf, border: `1px solid ${C.border}`, borderRadius: 12, padding: '14px 16px', marginBottom: 18 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: C.text, marginBottom: 8 }}>
              Group rules (version {rules.rulesVersion}){group.trusted_circle ? ' · Trusted/family circle' : ''}
            </div>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: C.sub, lineHeight: 1.65 }}>
              {rules.summary.map((line, i) => <li key={i} style={{ marginBottom: 6 }}>{line}</li>)}
            </ul>
            <Link href="/rules" target="_blank" style={{ color: C.teal, fontSize: 12.5, fontWeight: 700 }}>Read the full Susu Rules</Link>
          </div>

          {isActive ? (
            <div style={{ padding: 16, background: C.sf, borderRadius: 12, color: C.sub, fontSize: 14, fontWeight: 600, textAlign: 'center' }}>This group&apos;s cycle has already started, so new members cannot join.</div>
          ) : isFull ? (
            <div style={{ padding: 16, background: `${C.red}15`, borderRadius: 12, color: C.red, fontSize: 14, fontWeight: 600, textAlign: 'center' }}>This group is currently full.</div>
          ) : !loggedIn ? (
            <>
              <p style={{ fontSize: 13, color: C.sub, lineHeight: 1.6, marginBottom: 16, textAlign: 'center' }}>Sign in or create an account first — you will come back here to confirm before anything is joined.</p>
              <Btn full onClick={() => router.push(`/auth?invite=${encodeURIComponent(code)}`)}>Sign in to continue</Btn>
            </>
          ) : (
            <>
              <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', fontSize: 13, color: C.sub, lineHeight: 1.6, marginBottom: 16, cursor: 'pointer' }}>
                <input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} style={{ marginTop: 3, width: 16, height: 16, flexShrink: 0 }} />
                <span>I accept these group rules (version {rules.rulesVersion}) and the Susu Rules. I will pay {fmts(group.amount)} every {group.frequency} round, including after I have collected my pot. No verified ID means no payout.</span>
              </label>
              {err && <div role="alert" style={{ color: C.red, fontSize: 13, background: `${C.red}12`, border: `1px solid ${C.red}28`, borderRadius: 10, padding: '10px 14px', marginBottom: 14 }}>{err}</div>}
              <Btn full loading={join.isPending} disabled={!confirm} onClick={handleJoin}>Confirm &amp; Join {group.name}</Btn>
              <button type="button" onClick={() => router.push('/home')} style={{ width: '100%', marginTop: 12, background: 'none', border: 'none', color: C.sub, fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Not now</button>
            </>
          )}
        </div>
        <p style={{ textAlign: 'center', fontSize: 12, color: C.sub, marginTop: 20 }}>Invite code: {code}</p>
      </div>
    </div>
  )
}
