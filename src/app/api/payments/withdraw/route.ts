import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, genRef, rateLimit, round2, isPremiumActive } from '@/lib/api-helpers'
import { Paystack, PaystackError, ensureTransferRecipient } from '@/lib/services'
import { collectorGate, payoutHoldCheck, audit, claimRoundLock } from '@/lib/failsafe-server'
import { velocityExceeded, ghs, effectiveEarlyWithdrawalFeePercent, TRANSFER_FEE_GHS } from '@/lib/failsafe'

const schema = z.object({
  groupId: z.string().uuid(),
  roundId: z.string().uuid(),
  memberId: z.string().uuid().optional(),
  amount: z.number().positive().max(1000000),
  note: z.string().max(200).optional(),
  paymentMethodId: z.string().uuid(),
})

async function availableFor(supa: any, roundId: string, collectorMemberId: string): Promise<number> {
  // Collected = what non-exempt members actually paid this round.
  const { data: contribs } = await supa.from('round_contributions')
    .select('cash_paid,is_exempt,member_id').eq('round_id', roundId)
  // Verified cash only — manual marks never fund a withdrawal.
  const collected = round2((contribs ?? [])
    .filter((c: any) => !c.is_exempt && c.member_id !== collectorMemberId)
    .reduce((s: number, c: any) => s + Number(c.cash_paid ?? 0), 0))
  // Reserve BOTH pending and successful withdrawals/payouts so two
  // concurrent requests cannot draw the same money twice.
  const { data: txs } = await supa.from('transactions').select('amount')
    .eq('round_id', roundId).in('type', ['withdrawal', 'payout'])
    .in('status', ['pending', 'processing', 'success'])
  const drawn = round2((txs ?? []).reduce((s: number, t: any) => s + Number(t.amount), 0))
  const { data: roundRow } = await supa.from('rounds').select('late_fee_pot_credit').eq('id', roundId).maybeSingle()
  return round2(collected + Number(roundRow?.late_fee_pot_credit ?? 0) - drawn)
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  if (!(await rateLimit(`pay:withdraw:${auth.userId}`, 10, 60 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many withdrawal attempts. Try again later.', 429)

  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { groupId, roundId, memberId, note, paymentMethodId } = p.data
  const amount = round2(p.data.amount)
  if (Math.abs(p.data.amount * 100 - Math.round(p.data.amount * 100)) > 1e-9)
    return apiErr('Amount must have at most 2 decimal places', 400)
  const supa = auth.supabase

  const { data: user } = await supa.from('users')
    .select('is_premium,premium_expires_at,name').eq('id', auth.userId).maybeSingle()
  if (!isPremiumActive(user)) return apiErr('Premium subscription required for early withdrawals', 403)
  const dayAgo = new Date(Date.now() - 86400000).toISOString()
  const { count: withdrawalsToday } = await supa.from('transactions')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', auth.userId).eq('type', 'withdrawal').gte('initiated_at', dayAgo)
    .in('status', ['pending', 'processing', 'success'])
  if (velocityExceeded('withdrawalsPerDay', withdrawalsToday ?? 0))
    return apiErr('Daily withdrawal limit reached (3/day, fraud prevention). Try tomorrow or contact support.', 429)

  const { data: group } = await supa.from('groups').select('*').eq('id', groupId).maybeSingle()
  if (!group) return apiErr('Group not found', 404)
  if (group.cycle_status !== 'active') return apiErr('Group cycle is not active', 400)

  // memberId, if sent, must be the caller's own member row.
  const { data: member } = await supa.from('group_members').select('*')
    .eq('group_id', groupId).eq('user_id', auth.userId).maybeSingle()
  if (!member) return apiErr('You are not a member of this group', 403)
  if (memberId && memberId !== member.id) return apiErr('memberId does not belong to you', 403)
  if (member.status !== 'active' || member.waitlist) return apiErr('Your membership is not active', 403)

  const { data: round } = await supa.from('rounds').select('*')
    .eq('id', roundId).eq('group_id', groupId).maybeSingle()
  if (!round) return apiErr('Round not found in this group', 404)
  if (round.status !== 'open') return apiErr('This round is not open', 400)
  if (round.round_number !== group.current_round) return apiErr('Withdrawals are only allowed in the current round', 400)
  if (round.collector_id !== member.id) return apiErr('You are not the collector for this round', 403)
  if (group.early_withdrawal_allowed === false)
    return apiErr('Early withdrawal is not allowed in this group (admin rule, shown before joining)', 403)
  const { count: activeCount } = await supa.from('group_members')
    .select('id', { count: 'exact', head: true })
    .eq('group_id', groupId).eq('status', 'active').eq('waitlist', false)
  const gate = await collectorGate(supa, { group, member, memberCount: activeCount ?? 0 })
  if (gate) return apiErr(gate, 403)

  const { data: pm } = await supa.from('payment_methods')
    .select('*').eq('id', paymentMethodId).eq('user_id', auth.userId).maybeSingle()
  if (!pm) return apiErr('Payment method not found', 404)
  const hold = await payoutHoldCheck(supa, { userId: auth.userId, groupId, pm })
  if (hold) return apiErr(hold, 409)
  const feePercent = effectiveEarlyWithdrawalFeePercent(group.early_withdrawal_fee_percent)
  const fee = round2(amount * feePercent / 100)
  const netAmount = round2(amount - fee)
  if (netAmount <= 0) return apiErr('Amount too small after the early-withdrawal fee', 400)

  if (group.frozen) return apiErr(`Group is frozen: ${group.frozen_reason ?? 'support review'}. No withdrawal until resolved.`, 409)
  const lock = await claimRoundLock(supa, roundId)
  if (lock === null) return apiErr('Round is being paid out or changed. Try again in a moment.', 409)
  const available = await availableFor(supa, roundId, member.id)
  if (amount > available) return apiErr(`Only GHS ${Math.max(0, available).toFixed(2)} available right now`, 400)

  // Reserve first (pending counts against available), then re-check:
  // if a concurrent withdrawal grabbed the funds in between, back out.
  const reference = genRef('WDR')
  const { data: tx, error } = await supa.from('transactions').insert({
    user_id: auth.userId, group_id: groupId, round_id: roundId,
    type: 'withdrawal', status: 'pending', amount, currency: 'GHS',
    provider: pm.provider, provider_reference: reference,
    description: `Early withdrawal — Round ${round.round_number}`, note: note ?? null,
    metadata: { memberId: member.id, roundNumber: round.round_number, paymentMethodId, grossAmount: amount, fee, netAmount },
  }).select().single()
  if (error || !tx) return apiErr('Failed to create withdrawal record', 500)

  // Recheck membership AFTER inserting the reservation: if the
  // member exited (or was forfeited) in between, abort and fail
  // the transaction instead of paying an exited member.
  const { data: memberAfter } = await supa.from('group_members')
    .select('status,waitlist').eq('id', member.id).maybeSingle()
  if (!memberAfter || memberAfter.status !== 'active' || memberAfter.waitlist) {
    await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() })
      .eq('id', tx.id).eq('status', 'pending')
    return apiErr('Your membership is no longer active; withdrawal cancelled.', 409)
  }
  const afterReserve = await availableFor(supa, roundId, member.id)
  if (afterReserve < 0) {
    await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() }).eq('id', tx.id)
    return apiErr('Insufficient collected funds right now. Try a smaller amount.', 400)
  }

  try {
    const balance = await Paystack.getBalance()
    if (balance < netAmount + TRANSFER_FEE_GHS) throw new PaystackError('Platform balance does not cover this withdrawal. Held, not sent — contact support.', { ambiguous: false })
    const recipientCode = await ensureTransferRecipient(supa, pm, user?.name ?? 'Susu Member')
    // Final recheck immediately before money moves.
    const { data: memberFinal } = await supa.from('group_members')
      .select('status,waitlist').eq('id', member.id).maybeSingle()
    if (!memberFinal || memberFinal.status !== 'active' || memberFinal.waitlist)
      throw new PaystackError('Membership no longer active; withdrawal cancelled before transfer.', { ambiguous: false })
    await Paystack.initiateTransfer({
      amount: netAmount, recipient: recipientCode,
      reason: note ?? `Susu early withdrawal Round ${round.round_number}`, reference,
    })
    // Early withdrawal = collected. Exit/default debt now applies.
    await supa.from('group_members').update({ has_collected: true }).eq('id', member.id)
    // Fee revenue is booked only on confirmed transfer success
    // (webhook), never at initiation.
    await audit(supa, auth.userId, 'early_withdrawal', {
      targetType: 'transaction', targetId: tx.id, groupId,
      detail: { grossAmount: amount, fee, netAmount },
    })
    return apiOk({ transactionId: tx.id, reference, amount: netAmount, grossAmount: amount, fee, feePercent, available: afterReserve })
  } catch (e) {
    console.error('[payments/withdraw]', e)
    if (e instanceof PaystackError && e.ambiguous) {
      // Transfer may have gone through: leave pending, webhook decides.
      return apiErr('Withdrawal is unconfirmed and still pending. Do not retry yet — check your payment history shortly.', 503)
    }
    await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() })
      .eq('id', tx.id).eq('status', 'pending')
    return apiErr(e instanceof PaystackError ? e.message : 'Withdrawal failed. Please try again.', 503)
  }
}
