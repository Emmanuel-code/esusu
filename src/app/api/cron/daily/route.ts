import { NextRequest, NextResponse } from 'next/server'
import { createServiceSupabase } from '@/lib/supabase/service'
import { SmsService, Paystack } from '@/lib/services'
import { timingSafeEqualStr, round2 } from '@/lib/api-helpers'
import { applyDefault, refundCollateral, flagFraud, settlePayout, settleWithdrawal, settleRefundTransfer, failTransfer } from '@/lib/failsafe-server'
import { isContributionDefault } from '@/lib/failsafe'

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return new NextResponse('Cron not configured', { status: 503 }) // fail closed
  const header = req.headers.get('authorization') ?? ''
  if (!timingSafeEqualStr(header, `Bearer ${secret}`))
    return new NextResponse('Unauthorized', { status: 401 })

  const supa = createServiceSupabase()
  const today = new Date().toISOString().split('T')[0]
  const stats = { lateFeesApplied: 0, lateFeesCleared: 0, remindersSent: 0, premiumExpired: 0, groupsStarted: 0, payoutsReconciled: 0, roundsReopened: 0, defaultsApplied: 0, collateralRefunds: 0, fraudFlags: 0 }

  // ── 1. Late fees: apply once, clear when contribution is paid ──
  const { data: rounds } = await supa.from('rounds')
    .select('id,group_id,due_date,groups(name,amount,late_fee,grace_days)')
    .eq('status', 'open').lt('due_date', today)
  for (const round of rounds ?? []) {
    const g = round.groups as any
    const { data: contribs } = await supa.from('round_contributions')
      .select('id,member_id,amount_due,amount_paid,late_fee_applied,members:group_members(user_id,status)')
      .eq('round_id', round.id).eq('is_exempt', false)
    for (const c of contribs ?? []) {
      const m = (c as any).members
      if (!m || m.status !== 'active') continue
      const paidInFull = Number(c.amount_paid) >= Number(c.amount_due)
      // Paying the contribution does NOT erase an applied late fee:
      // late_fee_applied is the outstanding fee and only paying the
      // fee itself reduces it.
      if (paidInFull) continue
      if (!g || Number(g.late_fee) <= 0) continue // no fee configured
      if (Number(c.late_fee_applied) > 0) continue // already applied (idempotent)
      const graceDue = new Date(round.due_date)
      graceDue.setDate(graceDue.getDate() + (g.grace_days ?? 5))
      if (new Date() <= graceDue) continue
      // Conditional claim so overlapping cron runs apply it once.
      const { data: claimed } = await supa.from('round_contributions')
        .update({ late_fee_applied: g.late_fee }).eq('id', c.id).eq('late_fee_applied', 0)
        .select('id').maybeSingle()
      if (!claimed) continue
      await supa.from('notifications').insert({
        user_id: m.user_id, type: 'reminder', title: '⏰ Late Fee Applied',
        body: `A late fee of GHS ${Number(g.late_fee).toFixed(2)} has been added to your contribution for "${g.name}".`,
      })
      stats.lateFeesApplied++
    }
  }

  // ── 2. Payment reminders (due tomorrow, unpaid, once per day) ──
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  const tomorrowStr = tomorrow.toISOString().split('T')[0]
  const startOfToday = `${today}T00:00:00.000Z`
  const recentThreshold = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  const { data: dueContribs } = await supa.from('round_contributions')
    .select('id,amount_due,amount_paid,due_date,member_id,round_id,group_members(user_id,status,groups(id,name,amount))')
    .eq('due_date', tomorrowStr).eq('is_exempt', false)

  const reminderBatch: { phone: string; name: string; groupName: string; amount: number; dueDate: string }[] = []
  for (const c of dueContribs ?? []) {
    if (Number(c.amount_paid) >= Number(c.amount_due)) continue
    const gm = (c as any).group_members
    if (!gm || gm.status !== 'active') continue
    const remaining = round2(Number(c.amount_due) - Number(c.amount_paid))
    const body = `Your GHS ${remaining.toFixed(2)} contribution for "${gm.groups?.name}" is due tomorrow.`

    const { data: dupe } = await supa.from('notifications').select('id')
      .eq('user_id', gm.user_id).eq('type', 'reminder').eq('body', body)
      .gte('created_at', startOfToday).limit(1).maybeSingle()
    if (dupe) continue

    const { data: user } = await supa.from('users')
      .select('name,phone,last_seen_at').eq('id', gm.user_id).maybeSingle()
    await supa.from('notifications').insert({
      user_id: gm.user_id, type: 'reminder', title: '🔔 Payment Due Tomorrow', body,
      action_url: gm.groups?.id ? `/groups/${gm.groups.id}` : null,
    })
    stats.remindersSent++
    const isRecentlyActive = user?.last_seen_at && user.last_seen_at > recentThreshold
    if (user?.phone && !isRecentlyActive) {
      reminderBatch.push({
        phone: user.phone, name: user.name ?? 'Member',
        groupName: gm.groups?.name ?? 'your group', amount: remaining, dueDate: 'tomorrow',
      })
    }
  }
  if (reminderBatch.length > 0) {
    await SmsService.sendPaymentReminders(reminderBatch).catch(err =>
      console.error('[CRON] SMS batch error:', err))
  }

  // ── 3. Expire premium subscriptions ──────────────────────
  const { data: expiredUsers } = await supa.from('users')
    .select('id').eq('is_premium', true).lt('premium_expires_at', new Date().toISOString())
  for (const u of expiredUsers ?? []) {
    const { data: claimed } = await supa.from('users')
      .update({ is_premium: false, premium_plan: null })
      .eq('id', u.id).eq('is_premium', true).select('id').maybeSingle()
    if (!claimed) continue
    await supa.from('group_members').update({ is_premium: false }).eq('user_id', u.id)
    await supa.from('notifications').insert({
      user_id: u.id, type: 'system', title: 'Premium Expired',
      body: 'Your Susu Premium subscription has expired. Renew to keep early withdrawal access.',
    })
    stats.premiumExpired++
  }

  // ── 4. Auto-start full groups ────────────────────────────
  const { data: fillingGroups } = await supa.from('groups')
    .select('id,max_members').eq('cycle_status', 'filling')
  for (const g of fillingGroups ?? []) {
    const { count } = await supa.from('group_members')
      .select('id', { count: 'exact', head: true })
      .eq('group_id', g.id).eq('status', 'active').eq('waitlist', false)
      .eq('collateral_paid', true)
    if ((count ?? 0) >= g.max_members) {
      const { error } = await supa.rpc('maybe_start_group', { p_group_id: g.id })
      if (!error) stats.groupsStarted++
    }
  }

  // ── 5. Reconcile transfers with Paystack (settlement machine) ──
  // Every pending payout/withdrawal/refund older than 10 minutes is
  // verified against Paystack: success settles, failure reopens the
  // round / restores collateral. No collector stays stranded.
  const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString()
  const { data: pendingTransfers } = await supa.from('transactions').select('*')
    .in('type', ['payout', 'withdrawal', 'refund'])
    .in('status', ['pending', 'processing']).lt('initiated_at', tenMinAgo).limit(100)
  for (const tx of pendingTransfers ?? []) {
    try {
      const remote: any = await Paystack.getTransfer(tx.provider_reference)
      const status = String(remote?.status ?? '').toLowerCase()
      if (status === 'success') {
        const { data: claimed } = await supa.from('transactions')
          .update({ status: 'success', confirmed_at: new Date().toISOString() })
          .eq('id', tx.id).in('status', ['pending', 'processing']).select('*').maybeSingle()
        if (claimed) {
          // Cron-reconciled transfers book exactly what webhook-
          // settled ones do: fee revenue, ledger, early_withdrawals.
          if (tx.type === 'payout') await settlePayout(supa, claimed)
          else if (tx.type === 'withdrawal') await settleWithdrawal(supa, claimed)
          else if (tx.type === 'refund') await settleRefundTransfer(supa, claimed)
          stats.payoutsReconciled++
        }
      } else if (['failed', 'reversed', 'abandoned'].includes(status)) {
        const { data: claimed } = await supa.from('transactions')
          .update({ status: 'failed', failed_at: new Date().toISOString() })
          .eq('id', tx.id).in('status', ['pending', 'processing']).select('*').maybeSingle()
        if (claimed) { await failTransfer(supa, claimed, false); stats.roundsReopened++ }
      }
    } catch (e) { console.error('[CRON transfer verify]', tx.provider_reference, e) }
  }
  // Crash-resume: payouts already marked success/settled whose
  // round never advanced (crash mid-settle) get finished here.
  const { data: settledPayouts } = await supa.from('transactions').select('*')
    .eq('type', 'payout').eq('status', 'success')
    .order('initiated_at', { ascending: false }).limit(50)
  for (const tx of settledPayouts ?? []) {
    try { if (await settlePayout(supa, tx)) stats.payoutsReconciled++ }
    catch (e) { console.error('[CRON settle resume]', tx.provider_reference, e) }
  }
  // Expire stale charge reservations (money arriving later is
  // credited by the webhook as paid-after-failed, never trapped).
  await supa.from('transactions')
    .update({ status: 'failed', failed_at: new Date().toISOString() })
    .eq('status', 'pending').lt('expires_at', new Date().toISOString())
    .in('type', ['contribution', 'collateral', 'upfront', 'debt_repayment', 'late_fee', 'premium'])
  // Release guarantors whose cycle completed clean.
  const { data: completeForGuarantors } = await supa.from('groups')
    .select('id').eq('cycle_status', 'complete')
  for (const g of completeForGuarantors ?? []) {
    await supa.from('group_guarantors').update({ status: 'released', updated_at: new Date().toISOString() })
      .eq('group_id', g.id).in('status', ['accepted'])
  }

  // ── 6. Collect-and-run defaults ───────────────────────────
  // Collected (pot or early withdrawal) + contribution still owed
  // past due date + grace = default: seize, charge guarantor, debt.
  const { data: openRounds } = await supa.from('rounds')
    .select('id,group_id,round_number,due_date,groups(*)')
    .eq('status', 'open')
  for (const round of openRounds ?? []) {
    const g = round.groups as any
    if (!g || g.cycle_status !== 'active' || g.frozen) continue // frozen = death/dispute review; no automation
    const { data: contribs } = await supa.from('round_contributions')
      .select('*, member:group_members(*)')
      .eq('round_id', round.id).eq('is_exempt', false)
    for (const c of contribs ?? []) {
      const m = (c as any).member
      if (!m || m.status !== 'active') continue
      let collected = m.has_collected === true
      if (!collected) {
        const { data: wd } = await supa.from('transactions').select('id')
          .eq('user_id', m.user_id).eq('group_id', g.id).eq('type', 'withdrawal')
          .in('status', ['pending', 'processing', 'success']).limit(1)
        collected = (wd?.length ?? 0) > 0
      }
      const owed = round2(Number(c.amount_due) - Number(c.amount_paid) + Number(c.late_fee_applied ?? 0))
      if (!isContributionDefault({
        hasCollected: collected, amountDue: Number(c.amount_due),
        amountPaid: Number(c.amount_paid), dueDate: c.due_date,
        graceDays: g.grace_days ?? 5, today,
      })) continue
      try {
        const res = await applyDefault(supa, {
          group: g, member: m, owed, kind: 'default',
          reason: `Missed Round ${round.round_number} contribution past grace period after collecting`,
          sourceKey: `default:${c.id}`, contributionId: c.id,
        })
        if (!res.replay) stats.defaultsApplied++
      } catch (e) { console.error('[CRON default]', e) }
    }
  }

  // ── 7. Collateral refunds for completed cycles ────────────
  const { data: completeGroups } = await supa.from('groups')
    .select('*').eq('cycle_status', 'complete')
  for (const g of completeGroups ?? []) {
    const { data: members } = await supa.from('group_members').select('*')
      .eq('group_id', g.id).in('status', ['active', 'exited']).gt('collateral_balance', 0)
    for (const m of members ?? []) {
      if (m.default_flag) continue
      const r = await refundCollateral(supa, { group: g, member: m, reason: 'cycle complete' })
        .catch(() => null)
      if (r?.status === 'sent') stats.collateralRefunds++
    }
  }

  // ── 8. Fraud pattern scans ────────────────────────────────
  const { data: momoMethods } = await supa.from('payment_methods')
    .select('user_id,number').eq('type', 'momo')
  const byNumber = new Map<string, Set<string>>()
  for (const pm of momoMethods ?? []) {
    if (!byNumber.has(pm.number)) byNumber.set(pm.number, new Set())
    byNumber.get(pm.number)!.add(pm.user_id)
  }
  for (const [number, users] of byNumber) {
    if (users.size > 1) {
      for (const uid of users) {
        await flagFraud(supa, 'shared_momo',
          `MoMo number ending ${String(number).slice(-4)} is saved on ${users.size} accounts.`,
          { userId: uid, sourceKey: `shared-momo:${uid}` })
        stats.fraudFlags++
      }
    }
  }

  console.log('[CRON daily]', stats)
  return NextResponse.json({ ok: true, ...stats })
}
