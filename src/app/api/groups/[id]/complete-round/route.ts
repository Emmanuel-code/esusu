import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, genRef, round2, isPremiumActive } from '@/lib/api-helpers'
import { Paystack, PaystackError, ensureTransferRecipient } from '@/lib/services'
import { collectorGate, payoutHoldCheck, audit, claimRoundLock, applyDefault, notify } from '@/lib/failsafe-server'
import { velocityExceeded, payoutFromCash, commissionOnRemainingCash, TRANSFER_FEE_GHS } from '@/lib/failsafe'

const schema = z.object({
  roundId: z.string().uuid().optional(),
  // Explicit admin consent to pay a short pot (cash collected < gross).
  confirmShortfall: z.boolean().optional(),
})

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
  if (group.frozen) return apiErr(`Group is frozen: ${group.frozen_reason ?? 'support review'}. No payout until resolved.`, 409)

  const { data: round } = await supa.from('rounds').select('*')
    .eq('group_id', params.id)
    .eq(p.data.roundId ? 'id' : 'round_number', p.data.roundId ?? group.current_round)
    .maybeSingle()
  if (!round) return apiErr('Round not found', 404)
  if (round.round_number !== group.current_round) return apiErr('Only the current round can be completed', 400)
  if (round.status === 'paid_out') return apiErr('Round already paid out', 409)
  if (round.status === 'payout_pending') return apiErr('Payout already in progress for this round. Do not retry — it settles or reopens automatically.', 409)
  if (round.status !== 'open') return apiErr('Round is not open', 400)

  const { data: collector } = await supa.from('group_members').select('*')
    .eq('id', round.collector_id).eq('group_id', params.id).maybeSingle()
  if (!collector) return apiErr('Collector not found', 404)
  if (collector.status !== 'active' || collector.waitlist)
    return apiErr('Collector is not an active member; round cannot be paid out to them', 409)
  const { data: collectorUser } = await supa.from('users')
    .select('id,name,is_premium,premium_expires_at,rounds_completed,total_collected')
    .eq('id', collector.user_id).maybeSingle()
  if (!collectorUser) return apiErr('Collector account not found', 404)

  const { data: activeMembers } = await supa.from('group_members')
    .select('id').eq('group_id', params.id).eq('status', 'active').eq('waitlist', false)
  const memberCount = activeMembers?.length ?? 0
  if (memberCount < 2) return apiErr('Not enough active members to complete a round', 400)

  // Take the round lock first: a concurrent early withdrawal either
  // already reserved (counted below) or loses the lock and fails.
  const lock = await claimRoundLock(supa, round.id)
  if (lock === null) return apiErr('Round is being changed by another request. Try again in a moment.', 409)

  const grossPot = round2(Number(group.amount) * (memberCount - 1))
  const fetchContribs = async () => (await supa.from('round_contributions')
    .select('id,member_id,amount_due,amount_paid,cash_paid,manual_paid,late_fee_applied,is_exempt')
    .eq('round_id', round.id)).data ?? []
  let contribs = await fetchContribs()
  const cashOf = (rows: any[]) => round2(rows
    .filter((c: any) => !c.is_exempt)
    .reduce((sum: number, c: any) => sum + Number(c.cash_paid ?? 0), 0)
    + Number(round.late_fee_pot_credit ?? 0))
  const manualOf = (rows: any[]) => round2(rows
    .filter((c: any) => !c.is_exempt)
    .reduce((sum: number, c: any) => sum + Number(c.manual_paid ?? 0), 0))
  // ONLY verified cash funds a payout. Manual mark-paid money was
  // paid outside eSusu and is excluded by construction.
  let cashCollected = cashOf(contribs)
  let manualCollected = manualOf(contribs)

  const { data: wtxs } = await supa.from('transactions').select('amount,type,status')
    .eq('round_id', round.id).in('type', ['withdrawal', 'payout'])
    .in('status', ['pending', 'processing', 'success'])
  if ((wtxs ?? []).some((t: any) => t.type === 'payout'))
    return apiErr('A payout for this round is already in progress or complete', 409)
  const alreadyWithdrawn = round2((wtxs ?? [])
    .filter((t: any) => t.type === 'withdrawal')
    .reduce((sum: number, t: any) => sum + Number(t.amount), 0))

  // Due-date gate: before the due date the round may only complete
  // when every non-exempt member has paid in full. confirmShortfall
  // does not override this — early short completion is blocked.
  const today = new Date().toISOString().split('T')[0]
  const nonPayers = contribs.filter((c: any) => !c.is_exempt
    && round2(Number(c.amount_due) - Number(c.amount_paid)) > 0)
  const allPaid = nonPayers.length === 0
  if (round.due_date && today < String(round.due_date) && !allPaid)
    return apiErr(
      `Round is not due until ${round.due_date} and ${nonPayers.length} member(s) have not paid in full. Early completion is blocked until everyone pays or the due date passes.`,
      409)
  if (cashCollected < grossPot && !p.data.confirmShortfall)
    return apiErr(
      `Short pot: verified cash GHS ${cashCollected.toFixed(2)} of GHS ${grossPot.toFixed(2)} gross${manualCollected > 0 ? ` (GHS ${manualCollected.toFixed(2)} was marked paid outside eSusu and cannot fund this payout)` : ''}. Collect the rest first, or resend with confirmShortfall=true to pay the short pot with the shortfall on record.`,
      409)

  // Completing short after the due date: every non-payer's unpaid
  // obligation (contribution shortfall + outstanding late fee)
  // becomes a recorded debt — seized/guarantor-charged via
  // applyDefault once past grace, plain debt before that — so the
  // shortfall is never silently forgiven. Same source key as the
  // collectorGate prior-round check: never double-counted.
  let shortfallDebts = 0
  if (p.data.confirmShortfall && nonPayers.length > 0) {
    const graceEnd = new Date(`${round.due_date}T00:00:00Z`)
    graceEnd.setUTCDate(graceEnd.getUTCDate() + Math.max(0, group.grace_days ?? 5))
    const pastGrace = today > graceEnd.toISOString().split('T')[0]
    for (const c of nonPayers) {
      const owedShort = round2(Number(c.amount_due) - Number(c.amount_paid)
        + Number(c.late_fee_applied ?? 0))
      if (owedShort <= 0) continue
      const { data: debtor } = await supa.from('group_members').select('*')
        .eq('id', c.member_id).maybeSingle()
      if (!debtor) continue
      if (pastGrace) {
        await applyDefault(supa, {
          group, member: debtor, owed: owedShort, kind: 'default',
          reason: `Round ${round.round_number} completed short; unpaid contribution recorded as debt`,
          sourceKey: `shortfall:${c.id}`, actorId: auth.userId, contributionId: c.id,
        }).catch(e => console.error('[complete-round shortfall default]', e))
      } else {
        const { error } = await supa.from('member_debts').insert({
          group_id: params.id, member_id: debtor.id, user_id: debtor.user_id,
          kind: 'default', principal: owedShort,
          reason: `Round ${round.round_number} completed short; unpaid contribution recorded as debt`,
          source_key: `shortfall:${c.id}`,
        })
        if (!error) {
          await supa.from('group_members').update({ default_flag: true }).eq('id', debtor.id)
          await notify(supa, debtor.user_id, 'forfeit', 'Unpaid contribution recorded as debt',
            `Round ${round.round_number} in "${group.name}" was completed short and you still owed GHS ${owedShort.toFixed(2)}. It is recorded as a debt — repay it in the app to restore your standing.`,
            `/groups/${params.id}`)
        }
      }
      shortfallDebts++
    }
    // Seizures may have funded part of the pot: recompute from cash.
    contribs = await fetchContribs()
    cashCollected = cashOf(contribs)
    manualCollected = manualOf(contribs)
  }

  const premium = isPremiumActive(collectorUser)
  const feePercentRaw = Number(group.platform_fee_percent ?? 2.0)
  const feePercent = Number.isFinite(feePercentRaw) && feePercentRaw >= 0 && feePercentRaw <= 10 ? feePercentRaw : 2.0
  const commission = commissionOnRemainingCash({ cashCollected, alreadyWithdrawn, feePercent, premium })
  // Payout is capped at the gross pot (minus what was already
  // withdrawn): late-fee credits or overpayments can never pay the
  // collector more than the pot the group agreed.
  const payout = Math.min(
    payoutFromCash({ cashCollected, alreadyWithdrawn, commission }),
    Math.max(0, round2(grossPot - alreadyWithdrawn)))

  if (cashCollected <= 0)
    return apiErr('No verified cash collected in eSusu for this round yet. Manual marks do not fund payouts.', 400)
  if (payout <= 0)
    return apiErr(`Cash collected GHS ${cashCollected.toFixed(2)} minus withdrawals GHS ${alreadyWithdrawn.toFixed(2)} minus commission GHS ${commission.toFixed(2)} leaves no payout. Round stays open.`, 400)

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

  // Solvency: prove the Paystack balance covers this payout.
  try {
    const balance = await Paystack.getBalance()
    if (balance < payout + TRANSFER_FEE_GHS)
      return apiErr(`Platform balance (GHS ${balance.toFixed(2)}) does not cover this payout (GHS ${payout.toFixed(2)}). Round stays open; contact support.`, 503)
  } catch (e) {
    return apiErr('Could not verify platform balance. Payout not sent; try again shortly.', 503)
  }

  // Claim open -> payout_pending. The round does NOT advance and the
  // collector is NOT marked collected until transfer.success.
  const { data: claimed } = await supa.from('rounds')
    .update({ status: 'payout_pending', total_pot: grossPot, total_collected: cashCollected })
    .eq('id', round.id).eq('status', 'open').eq('lock_version', lock)
    .select('id').maybeSingle()
  if (!claimed) return apiErr('Round changed by another request. Try again.', 409)
  const revertRound = async () => {
    await supa.from('rounds').update({ status: 'open', payout_date: null })
      .eq('id', round.id).eq('status', 'payout_pending')
  }

  const reference = genRef('PAY')
  const { data: tx, error: txErr } = await supa.from('transactions').insert({
    user_id: collector.user_id, group_id: params.id, round_id: round.id,
    type: 'payout', status: 'pending', amount: payout, currency: 'GHS',
    provider: pm.provider, provider_reference: reference,
    description: `Round ${round.round_number} payout — ${group.name}`,
    metadata: { memberId: collector.id, roundNumber: round.round_number, grossPot, cashCollected, manualCollected, alreadyWithdrawn, commission, feePercent: premium ? 0 : feePercent, shortfallConfirmed: !!p.data.confirmShortfall, shortfallDebts },
  }).select().single()
  if (txErr || !tx) { await revertRound(); return apiErr('Failed to record payout. Round stays open.', 500) }

  try {
    const recipientCode = await ensureTransferRecipient(supa, pm, collectorUser.name ?? 'Susu Member')
    await Paystack.initiateTransfer({
      amount: payout, recipient: recipientCode,
      reason: `Susu Round ${round.round_number} payout — ${group.name}`, reference,
    })
  } catch (e) {
    console.error('[complete-round transfer]', e)
    if (e instanceof PaystackError && e.ambiguous)
      return apiErr('Payout transfer is unconfirmed and still pending. Do not retry — it will be reconciled automatically.', 503)
    await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() }).eq('id', tx.id)
    await revertRound()
    return apiErr(e instanceof PaystackError ? e.message : 'Payout transfer failed. Round stays open.', 503)
  }

  await supa.from('group_logs').insert({
    group_id: params.id, user_id: auth.userId, type: 'payout',
    text: `Round ${round.round_number} payout of GHS ${payout.toFixed(2)} initiated from verified cash GHS ${cashCollected.toFixed(2)} (withdrawn GHS ${alreadyWithdrawn.toFixed(2)}, commission GHS ${commission.toFixed(2)}). Round completes when Paystack confirms.`,
  })
  await supa.from('notifications').insert({
    user_id: collector.user_id, type: 'payout', title: '💰 Payout on its way',
    body: `GHS ${payout.toFixed(2)} is being sent to your ${pm.provider} account. It is confirmed only when Paystack reports success — watch for the confirmation.`,
  })
  await audit(supa, auth.userId, 'round_payout_initiated', {
    targetType: 'round', targetId: round.id, groupId: params.id,
    detail: { payout, commission, cashCollected, manualCollected, collectorMemberId: collector.id },
  })
  return apiOk({
    initiated: true, status: 'payout_pending', netPayout: payout, commission,
    grossPot, cashCollected, manualCollected, alreadyWithdrawn,
    transactionId: tx.id, reference,
  })
}
