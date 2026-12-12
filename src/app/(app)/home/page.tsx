'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useGroups, useMarkNotifRead, useJoinByCode, useNotificationsQuery, useTxHistory } from '@/hooks'
import { useStore, useUser, useNotifications } from '@/store'
import { Avatar, Bar, Tag, Btn, Skeleton, Inp, Modal, ErrorState, ReceiptList } from '@/components/ui'
import { CreateGroupModal, PremiumModal, PhoneLinkModal } from '@/components/groups'
import type { Group } from '@/types'

import { motion, AnimatePresence } from 'framer-motion'

const C = { teal: '#00c9a7', tealD: '#003d32', gold: '#f5a623', goldD: '#3d2800', green: '#22d17a', text: '#e8ecff', sub: '#7a8aaa', muted: '#94a8cc', card: '#111827', border: '#1e2a3a', premBg: '#1a1000', premBdr: 'rgba(245,166,35,.22)' }
const FD = "'Playfair Display',Georgia,serif"
const tCol = (s: number) => s >= 85 ? C.green : s >= 65 ? C.gold : '#ff4d6d'
const tLbl = (s: number) => s >= 85 ? 'Trusted' : s >= 65 ? 'Fair' : 'At Risk'
const fmts = (n: number) => `GHS ${Number(n).toLocaleString('en-GH', { maximumFractionDigits: 0 })}`

const vIn: any = {
  off: { opacity: 0, y: 12 },
  on: { opacity: 1, y: 0, transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] } }
}

const vCont: any = {
  off: { opacity: 0 },
  on: { opacity: 1, transition: { staggerChildren: 0.08 } }
}

type MS = null | 'create' | 'premium' | 'join' | 'link-phone'

export default function HomePage() {
  const user = useUser()!;
  const notifications = useNotifications()
  const { data: groups = [], isLoading, isError: groupsError, error: groupsErr, refetch: refetchGroups, isFetching: groupsFetching } = useGroups()
  const { isError: notifError, refetch: refetchNotifs } = useNotificationsQuery()
  const { data: txs = [], isError: txError, refetch: refetchTxs, isFetching: txFetching } = useTxHistory()
  // Paystack return: /home?payment=success|pending|failed|cancelled&ref=…
  const [payReturn, setPayReturn] = useState<{ payment: string; ref: string } | null>(null)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const payment = q.get('payment'); const ref = q.get('ref') ?? ''
    if (payment) { setPayReturn({ payment, ref }); refetchTxs(); refetchGroups() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const dismissPayReturn = () => {
    setPayReturn(null)
    const url = new URL(window.location.href); url.searchParams.delete('payment'); url.searchParams.delete('ref')
    window.history.replaceState(null, '', url.toString())
  }
  const returnTx = payReturn?.ref ? txs.find(t => t.providerReference === payReturn.ref) : undefined
  const { mutate: markRead } = useMarkNotifRead(); const { mutate: joinByCode, isPending: joining } = useJoinByCode()

  const [modal, setModal] = useState<MS>(null);
  const [joinCode, setJCode] = useState(''); const [joinConfirm, setJoinConfirm] = useState(false);
  const unread = notifications.filter(n => !n.read);
  const h = new Date().getHours();
  const greeting = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const myCol = groups.find(g => { const me = g.members?.find(m => m.userId === user.id); return g.cycleStatus === 'active' && me && me.position === g.currentRound })

  const openAction = (type: MS) => {
    if (!user?.phone) return setModal('link-phone')
    setModal(type)
  }

  return (
    <motion.div
      initial="off" animate="on" variants={vCont}
      style={{ padding: '20px 18px', maxWidth: 900, margin: '0 auto' }}
    >
      <motion.div variants={vIn} style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 26, fontWeight: 900, color: C.text, fontFamily: FD, lineHeight: 1.2, letterSpacing: '-.02em', margin: 0 }}>
          {greeting}, <span style={{ backgroundImage: `linear-gradient(135deg,${C.teal},${C.green})`, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>{user.name?.split(' ')[0] ?? 'there'}</span>{user.isPremium ? ' ⭐' : ''}
        </h1>
        <p style={{ fontSize: 14, color: C.sub, marginTop: 4, margin: '4px 0 0' }}>Here&apos;s your Susu overview</p>
      </motion.div>

      {payReturn && (
        <motion.div variants={vIn} role="status" style={{ background: payReturn.payment === 'success' ? '#052e1a' : payReturn.payment === 'failed' || payReturn.payment === 'cancelled' ? '#3d0010' : '#3d2800', border: `1px solid ${payReturn.payment === 'success' ? '#22d17a55' : payReturn.payment === 'failed' || payReturn.payment === 'cancelled' ? '#ff4d6d55' : '#f5a62355'}`, borderRadius: 14, padding: '16px 18px', marginBottom: 16 }}>
          <div style={{ fontSize: 16, fontWeight: 900, color: C.text, marginBottom: 6 }}>
            {payReturn.payment === 'success' ? 'Payment confirmed ✓' : payReturn.payment === 'failed' ? 'Payment did not go through' : payReturn.payment === 'cancelled' ? 'Payment cancelled' : 'Payment not confirmed yet'}
          </div>
          <p style={{ fontSize: 14, color: C.sub, lineHeight: 1.65, margin: '0 0 10px' }}>
            {payReturn.payment === 'success'
              ? 'Paystack confirmed this payment. Your receipt is below and stays in Profile → Receipts.'
              : payReturn.payment === 'failed' || payReturn.payment === 'cancelled'
                ? 'No money was confirmed for this attempt. If money left your account anyway, do not pay again — keep the reference and contact support.'
                : 'We have not received confirmation yet. Do not pay again. Confirmed payments are applied automatically — check again in a few minutes.'}
            {payReturn.ref && <> Reference: <span style={{ fontFamily: "'JetBrains Mono',monospace", wordBreak: 'break-all' }}>{payReturn.ref}</span></>}
          </p>
          {returnTx
            ? <ReceiptList txs={[returnTx]} highlightRef={payReturn.ref} />
            : payReturn.ref && <p style={{ fontSize: 14, color: C.sub, lineHeight: 1.65, margin: '0 0 10px' }}>{txError ? 'We could not load your receipts just now.' : 'This payment is not in your receipts yet — it may still be confirming.'}</p>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Btn sm v="outline" loading={txFetching} onClick={() => { refetchTxs(); refetchGroups() }}>Check again</Btn>
            <Btn sm v="ghost" onClick={dismissPayReturn}>Dismiss</Btn>
          </div>
        </motion.div>
      )}

      {myCol && (() => {
        const aM = myCol.members?.filter(m => m.status === 'active') ?? []; const tIn = aM.reduce((s, m) => s + (m.paidThisRound ?? 0), 0); const tPot = myCol.amount * Math.max(0, aM.length - 1); return (<motion.div variants={vIn} style={{ background: `${C.gold}12`, border: `1px solid ${C.goldD}`, borderRadius: 14, padding: '14px 18px', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 13, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 30 }}>🎯</span><div style={{ flex: 1, minWidth: 160 }}><div style={{ fontSize: 14.5, fontWeight: 900, color: C.gold }}>You&apos;re collecting this round!</div><div style={{ fontSize: 13.5, color: C.sub, marginTop: 2 }}>{myCol.name} · {fmts(tIn)}/{fmts(tPot)} paid in</div><div style={{ marginTop: 6 }}><Bar val={tIn} max={tPot} color={C.gold} h={5} /></div></div>
          <Link href={`/groups/${myCol.id}`}><Btn sm v="gold">View →</Btn></Link>
        </motion.div>)
      })()}

      {unread.length > 0 && <motion.div variants={vIn} style={{ background: `${C.teal}09`, border: `1px solid ${C.tealD}`, borderRadius: 13, padding: '13px 16px', marginBottom: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 9 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: C.text }}>🔔 {unread.length} new notification{unread.length > 1 ? 's' : ''}</div>
          <button type="button" style={{ background: 'none', border: 'none', fontSize: 13.5, color: C.teal, cursor: 'pointer', fontWeight: 800, fontFamily: 'inherit', minHeight: 48, padding: '12px 4px' }} onClick={() => markRead('all')}>Mark all read</button>
        </div>
        {unread.slice(0, 3).map(n => <button type="button" key={n.id} onClick={() => markRead(n.id)} style={{ display: 'block', width: '100%', textAlign: 'left', fontFamily: 'inherit', background: 'none', border: 'none', borderTop: `1px solid ${C.border}`, fontSize: 14, color: C.sub, padding: '12px 0', minHeight: 48, cursor: 'pointer', lineHeight: 1.55 }}><strong style={{ color: C.text }}>{n.title}</strong> — {n.body}</button>)}
      </motion.div>}

      {notifError && unread.length === 0 && <motion.div variants={vIn} role="alert" style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 13, padding: '12px 16px', marginBottom: 18, fontSize: 14, color: C.sub, lineHeight: 1.6 }}>
        Notifications could not be loaded — this does not mean you have none.{' '}
        <button type="button" onClick={() => refetchNotifs()} style={{ background: 'none', border: 'none', color: C.teal, fontWeight: 900, cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, padding: '12px 4px', minHeight: 48 }}>Retry</button>
      </motion.div>}

      <motion.div variants={vIn} className="stat-grid" style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 11, marginBottom: 22 }}>
        <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 13, padding: '15px 17px' }}><div style={{ fontSize: 13.5, color: C.muted, textTransform: 'uppercase', letterSpacing: '.07em' }}>Total Contributed</div><div style={{ fontSize: 30, fontWeight: 900, color: C.teal, fontFamily: FD, margin: '3px 0', letterSpacing: '-.02em' }}>{fmts(user.totalContributed)}</div><div style={{ fontSize: 13.5, color: C.sub }}>across {groups.length} group{groups.length !== 1 ? 's' : ''}</div></div>
        <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 13, padding: '15px 17px' }}><div style={{ fontSize: 13.5, color: C.muted, textTransform: 'uppercase', letterSpacing: '.07em' }}>Trust Score</div>{user.totalPayments > 0 ? <><div style={{ fontSize: 30, fontWeight: 900, color: tCol(user.trustScore), fontFamily: FD, margin: '3px 0' }}>{user.trustScore}</div><div style={{ fontSize: 13.5, color: tCol(user.trustScore), fontWeight: 700 }}>{tLbl(user.trustScore)}</div></> : <><div style={{ fontSize: 30, fontWeight: 900, color: C.sub, fontFamily: FD, margin: '3px 0' }}>New</div><div style={{ fontSize: 13.5, color: C.sub, fontWeight: 700 }}>No payments yet</div></>}</div>
      </motion.div>

      <motion.div variants={vIn} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 13, flexWrap: 'wrap', gap: 8 }}>
        <h2 style={{ fontSize: 17, fontWeight: 900, color: C.text, fontFamily: FD, margin: 0 }}>My Groups</h2>
        <div style={{ display: 'flex', gap: 8 }}><Btn sm v="ghost" onClick={() => openAction('join')}>Join by Code</Btn><Btn sm onClick={() => openAction('create')} icon="+">New Group</Btn></div>
      </motion.div>

      {isLoading && [0, 1].map(i => <motion.div variants={vIn} key={i} style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 14, padding: 16, marginBottom: 11 }}><div style={{ display: 'flex', gap: 11, marginBottom: 11, alignItems: 'center' }}><Skeleton w={36} h={36} r={8} /><div style={{ flex: 1 }}><Skeleton h={13} /><div style={{ marginTop: 5 }}><Skeleton w="55%" h={11} /></div></div></div><Skeleton h={6} r={99} /></motion.div>)}

      {!isLoading && groupsError && groups.length === 0 && <ErrorState title="Could not load your groups" message={groupsErr instanceof Error ? groupsErr.message : undefined} onRetry={() => refetchGroups()} retrying={groupsFetching} />}
      {!isLoading && groupsError && groups.length > 0 && <div role="alert" style={{ background: '#3d2800', border: '1px solid #f5a62355', borderRadius: 12, padding: '12px 16px', marginBottom: 14, fontSize: 14, lineHeight: 1.6, color: '#f5d9a0' }}>Showing your last loaded groups — refreshing failed, so amounts may be out of date. <button type="button" onClick={() => refetchGroups()} style={{ background: 'none', border: 'none', color: C.teal, fontWeight: 900, cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, padding: '12px 4px', minHeight: 48 }}>Retry</button></div>}
      {!isLoading && !groupsError && groups.length === 0 && <motion.div variants={vIn} style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 14, padding: 36, textAlign: 'center' }}><div style={{ fontSize: 36, marginBottom: 12 }}>👥</div><div style={{ fontSize: 15, fontWeight: 700, color: C.text, marginBottom: 5 }}>No groups yet</div><div style={{ fontSize: 14, color: C.sub, marginBottom: 16 }}>Create or join a Susu group to start saving</div><Btn onClick={() => openAction('create')} icon="+">Create First Group</Btn></motion.div>}

      {groups.map(g => {
        const me = g.members?.find(m => m.userId === user.id); const aM = g.members?.filter(m => m.status === 'active' && !m.waitlist) ?? []
        const isCol = !!(me && me.position === g.currentRound && g.cycleStatus === 'active')
        const stC = g.cycleStatus === 'active' ? C.green : g.cycleStatus === 'filling' ? C.gold : C.muted
        const col = aM.find(m => m.position === g.currentRound); const paid = aM.filter(m => m.id !== col?.id && (m.paidThisRound ?? 0) >= g.amount).length
        return <Link key={g.id} href={`/groups/${g.id}`} style={{ textDecoration: 'none', display: 'block' }}>
          <motion.div
            variants={vIn}
            whileHover={{ y: -2, borderColor: C.tealD }}
            style={{ background: C.card, border: `1px solid ${isCol ? C.goldD : C.border}`, borderRadius: 14, padding: 16, marginBottom: 11, cursor: 'pointer', transition: 'border-color .2s' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 11 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span style={{ fontSize: 27, lineHeight: 1 }}>{g.emoji}</span><div><div style={{ fontSize: 14.5, fontWeight: 900, color: C.text }}>{g.name}</div><div style={{ fontSize: 14, color: C.sub }}>{g.frequency} · {fmts(g.amount)}/round</div></div></div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}><Tag c={stC}>{g.cycleStatus === 'active' ? `R${g.currentRound}/${aM.length}` : g.cycleStatus === 'filling' ? `${aM.length}/${g.maxMembers} filled` : 'Complete'}</Tag>{isCol && <Tag c={C.gold} sm>🎯 Your turn</Tag>}</div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <div style={{ fontSize: 13.5, color: C.muted }}>Pot: <strong style={{ color: C.text }}>{fmts(g.amount * Math.max(0, aM.length - 1))}</strong></div>
              <div style={{ fontSize: 13.5, color: C.muted }}>My pos: <strong style={{ color: C.text }}>#{me?.position ?? '—'}</strong></div>
              {g.cycleStatus === 'active' && <div style={{ fontSize: 13.5, color: C.muted }}>{paid}/{Math.max(0, aM.length - 1)} paid</div>}
            </div>
            {me && g.cycleStatus === 'active' && <div style={{ fontSize: 13.5, color: isCol ? C.gold : C.sub, fontWeight: 700, marginTop: 9, lineHeight: 1.55 }}>{isCol ? '🎯 You collect this round' : me.position > g.currentRound ? `You collect in round ${me.position} (${me.position - g.currentRound} round${me.position - g.currentRound === 1 ? '' : 's'} away) · pot ${fmts(g.amount * Math.max(0, aM.length - 1))} before fees` : 'You have collected this cycle — keep paying each round'}</div>}
          </motion.div>
        </Link>
      })}

      {!user.isPremium && groups.length > 0 && <motion.div variants={vIn} style={{ background: C.premBg, border: `1px solid ${C.premBdr}`, borderRadius: 14, padding: 18, marginTop: 20, display: 'flex', alignItems: 'center', gap: 13, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 28 }}>⭐</span><div style={{ flex: 1 }}><div style={{ fontSize: 14.5, fontWeight: 900, color: C.gold }}>Upgrade to Premium</div><div style={{ fontSize: 13.5, color: C.sub, marginTop: 2 }}>Early withdrawals · 0% payout fee · AI advisor</div></div>
        <Btn sm v="premium" onClick={() => setModal('premium')}>Upgrade — GH₵49/mo</Btn>
      </motion.div>}

      <AnimatePresence>
        {modal === 'create' && <CreateGroupModal onClose={() => setModal(null)} />}
        {modal === 'premium' && <PremiumModal onClose={() => setModal(null)} />}
        {modal === 'link-phone' && <PhoneLinkModal onClose={() => setModal(null)} />}
        {modal === 'join' && <Modal title="Join by Invite Code" sub="Enter the code shared by the group admin" onClose={() => setModal(null)}>
          <div style={{ marginBottom: 14 }}><Inp value={joinCode} onChange={v => setJCode(v.toUpperCase())} placeholder="e.g. A1B2C3D4" ariaLabel="Invite code" style={{ fontFamily: "'JetBrains Mono',monospace", letterSpacing: '.1em' }} /></div>
          <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', fontSize: 12.5, color: C.sub, lineHeight: 1.55, marginBottom: 16, cursor: 'pointer' }}>
            <input type="checkbox" checked={joinConfirm} onChange={e => setJoinConfirm(e.target.checked)} style={{ marginTop: 2, width: 22, height: 22, flexShrink: 0 }} />
            <span>Next step shows the group exact rules (amount, collateral, order, fees). You accept them there before joining — no join without acceptance.</span>
          </label>
          <Btn full loading={joining} disabled={joinCode.length < 6 || !joinConfirm} onClick={() => { window.location.href = `/join/${encodeURIComponent(joinCode)}` }}>See group rules &amp; join</Btn>
        </Modal>}
      </AnimatePresence>
    </motion.div>
  )
}
