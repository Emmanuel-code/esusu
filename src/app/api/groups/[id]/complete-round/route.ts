import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, genRef, round2, isPremiumActive } from '@/lib/api-helpers'
import { Paystack, PaystackError, ensureTransferRecipient } from '@/lib/services'
import { collectorGate, payoutHoldCheck, refundCollateral, audit } from '@/lib/failsafe-server'
import { velocityExceeded } from '@/lib/failsafe'

const schema = z.object({ roundId: z.string().uuid().optional() })

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase
  const p = schema.safeParse(await req.json().catch(() => ({})))
  if (!p.success) return apiErr('Invalid roundId', 400)

  const { data: group } = await supa.from('groups').select('*').eq('id', params.id).maybeSingle()
  if (!group) return apiErr('Group not found', 404)
  if (group.created_by !== auth.userId) return apiErr('Only group admin can complete rounds', 403)
  if (group.cycle_status !== 'active') return apiErr('Group is not in active cycle', 400)

  const { data: round } = await supa.from('rounds').select('*')
    .eq('group_id', params.id)
    .eq(p.data.roundId ? 'id' : 'round_number', p.data.roundId ?? group.current_round)
    .maybeSingle()
  if (!round) return apiErr('Round not found', 404)
  if (round.round_number !== group.current_round) return apiErr('Only the current round can be completed', 400)
  if (round.status === 'paid_out') return apiErr('Round already paid out', 409)
  if (round.status !== 'open') return apiErr('Round is not open', 400)

  const { data: collector } = await supa.from('group_members').select('*')
    .eq('id', round.collector_id).eq('group_id', params.id).maybeSingle()
  if (!collector) return apiErr('Collector not found', 404)
  const { data: collectorUser } = await supa.from('users')
    .select('id,name,is_premium,premium_expires_at,rounds_completed,total_collected')
    .eq('id', collector.user_id).maybeSingle()
  if (!collectorUser) return apiErr('Collector account not found', 404)

  const { data: activeMembers } = await supa.from('group_members')
    .select('id').eq('group_id', params.id).eq('status', 'active').eq('waitlist', false)
  const memberCount = activeMembers?.length ?? 0
  if (memberCount < 2) return apiErr('Not enough active members to complete a round', 400)

  // Collector is exempt: pot comes from the other members only.
  const grossPot = round2(Number(group.amount) * (memberCount - 1))
  const { data: contribs } = await supa.from('round_contributions')
    .select('amount_paid,is_exempt').eq('round_id', round.id)
  const totalCollected = round2((contribs ?? [])
    .filter((c: any) => !c.is_exempt)
    .reduce((s: number, c: any) => s + Number(c.amount_paid), 0))

  const { data: wtxs } = await supa.from('transactions').select('amount,type,status')
    .eq('round_id', round.id).in('type', ['withdrawal', 'payout'])
    .in('status', ['pending', 'processing', 'success'])
  if ((wtxs ?? []).some((t: any) => t.type === 'payout'))
    return apiErr('A payout for this round is already in progress or complete', 409)
  const alreadyWithdrawn = round2((wtxs ?? [])
    .filter((t: any) => t.type === 'withdrawal')
    .reduce((s: number, t: any) => s + Number(t.amount), 0))

  const premium = isPremiumActive(collectorUser)
  const feePercentRaw = Number(group.platform_fee_percent ?? 2.0)
  const feePercent = Number.isFinite(feePercentRaw) && feePercentRaw >= 0 && feePercentRaw <= 10 ? feePercentRaw : 2.0
  const commission = premium ? 0 : round2(grossPot * (feePercent / 100))
  const payout = round2(totalCollected - alreadyWithdrawn - commission)

  if (totalCollected <= 0) return apiErr('No contributions collected yet for this round', 400)
  if (payout <= 0) {
    return apiErr(
      `Collected GHS ${totalCollected.toFixed(2)} minus withdrawals GHS ${alreadyWithdrawn.toFixed(2)} minus commission GHS ${commission.toFixed(2)} leaves no payout. Round stays open.`,
      400)
  }

  // Fail-safe gates: rules re-acceptance, guarantor, cooling period.
  const gate = await collectorGate(supa, { group, member: collector, memberCount })
  if (gate) return apiErr(gate, 403)
  const dayAgo = new Date(Date.now() - 86400000).toISOString()
  const { count: payoutAttempts } = await supa.from('transactions')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', collector.user_id).eq('type', 'payout').gte('initiated_at', dayAgo)
  if (velocityExceeded('payoutAttemptsPerDay', payoutAttempts ?? 0))
    return apiErr('Daily payout attempt limit reached (fraud prevention). Try tomorrow or contact support.', 429)

  const { data: pm } = await supa.from('payment_methods').select('*')
    .eq('user_id', collector.user_id)
    .order('is_default', { ascending: false }).order('created_at', { ascending: true })
    .limit(1).maybeSingle()
  if (!pm) return apiErr('Collector has no payment method on file. Round stays open.', 400)
  const hold = await payoutHoldCheck(supa, { userId: collector.user_id, groupId: params.id, pm })
  if (hold) return apiErr(hold, 409)

  // Idempotent claim: only one caller can move open → paid_out.
  const { data: claimed } = await supa.from('rounds')
    .update({ status: 'paid_out', payout_date: new Date().toISOString().split('T')[0], total_pot: grossPot, total_collected: totalCollected })
    .eq('id', round.id).eq('status', 'open')
    .select('id').maybeSingle()
  if (!claimed) return apiErr('Round already paid out', 409)

  const revertRound = async () => {
    await supa.from('rounds').update({ status: 'open', payout_date: null })
      .eq('id', round.id).eq('status', 'paid_out')
  }

  const reference = genRef('PAY')
  const { data: tx, error: txErr } = await supa.from('transactions').insert({
    user_id: collector.user_id, group_id: params.id, round_id: round.id,
    type: 'payout', status: 'pending', amount: payout, currency: 'GHS',
    provider: pm.provider, provider_reference: reference,
    description: `Round ${round.round_number} payout — ${group.name}`,
    metadata: { memberId: collector.id, roundNumber: round.round_number, grossPot, totalCollected, alreadyWithdrawn, commission, feePercent: premium ? 0 : feePercent },
  }).select().single()
  if (txErr || !tx) {
    await revertRound()
    return apiErr('Failed to record payout. Round stays open.', 500)
  }

  try {
    const recipientCode = await ensureTransferRecipient(supa, pm, collectorUser.name ?? 'Susu Member')
    await Paystack.initiateTransfer({
      amount: payout, recipient: recipientCode,
      reason: `Susu Round ${round.round_number} payout — ${group.name}`, reference,
    })
  } catch (e) {
    console.error('[complete-round transfer]', e)
    if (e instanceof PaystackError && e.ambiguous) {
      // Money may be on its way. Keep round claimed + tx pending;
      // the transfer webhook (or daily cron reconciliation) settles it.
      return apiErr('Payout transfer is unconfirmed and still pending. Do not retry — it will be reconciled automatically.', 503)
    }
    await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() }).eq('id', tx.id)
    await revertRound()
    return apiErr(e instanceof PaystackError ? e.message : 'Payout transfer failed. Round stays open.', 503)
  }

  // Transfer initiated successfully: settle the round.
  await supa.from('group_members').update({ has_collected: true }).eq('id', collector.id)
  await supa.from('users').update({
    rounds_completed: (collectorUser.rounds_completed ?? 0) + 1,
    total_collected: round2(Number(collectorUser.total_collected ?? 0) + payout),
  }).eq('id', collector.user_id)

  if (commission > 0) {
    const { data: existingRev } = await supa.from('platform_revenue').select('id')
      .eq('source_group_id', params.id).eq('type', 'commission')
      .eq('metadata->>roundId', round.id).maybeSingle()
    if (!existingRev) {
      await supa.from('platform_revenue').insert({
        type: 'commission', amount: commission,
        source_user_id: collector.user_id, source_group_id: params.id, source_tx_id: tx.id,
        metadata: { roundId: round.id, roundNumber: round.round_number, grossPot, feePercent },
      })
    }
  }

  await supa.from('group_logs').insert({
    group_id: params.id, user_id: auth.userId, type: 'payout',
    text: `Round ${round.round_number} payout of GHS ${payout.toFixed(2)} sent (collected GHS ${totalCollected.toFixed(2)}, withdrawn GHS ${alreadyWithdrawn.toFixed(2)}, commission GHS ${commission.toFixed(2)}).`,
  })
  await supa.from('notifications').insert({
    user_id: collector.user_id, type: 'payout', title: '💰 Round Complete!',
    body: `Round ${round.round_number} complete. GHS ${payout.toFixed(2)} is being sent to your ${pm.provider} account (collected GHS ${totalCollected.toFixed(2)}${alreadyWithdrawn > 0 ? `, already withdrawn GHS ${alreadyWithdrawn.toFixed(2)}` : ''}${commission > 0 ? `, platform fee GHS ${commission.toFixed(2)}` : ', no platform fee'}).`,
  })
  await supa.from('transactions')
    .update({ metadata: { ...(tx.metadata as any), settled: true } }).eq('id', tx.id)
  await audit(supa, auth.userId, 'round_completed', {
    targetType: 'round', targetId: round.id, groupId: params.id,
    detail: { payout, commission, collectorMemberId: collector.id },
  })
  await supa.rpc('advance_to_next_round', { p_group_id: params.id })
  // Cycle finished? Return remaining collateral to clean members.
  const { data: after } = await supa.from('groups').select('cycle_status').eq('id', params.id).maybeSingle()
  if (after?.cycle_status === 'complete') {
    const { data: members } = await supa.from('group_members').select('*')
      .eq('group_id', params.id).in('status', ['active', 'exited'])
    for (const m of members ?? []) {
      if (Number(m.collateral_balance ?? 0) > 0 && !m.default_flag) {
        await refundCollateral(supa, { group, member: m, reason: 'cycle complete' })
          .catch(e => console.error('[collateral refund]', e))
      }
    }
  }

  return apiOk({
    completed: true, nextRound: group.current_round + 1,
    netPayout: payout, commission, grossPot, totalCollected, alreadyWithdrawn,
    transactionId: tx.id, reference,
  })
}
