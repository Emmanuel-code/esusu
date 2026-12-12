import { NextRequest, NextResponse } from 'next/server'
import { createServiceSupabase } from '@/lib/supabase/service'
import { Paystack } from '@/lib/services'
import { PREMIUM_PRICES, round2 } from '@/lib/api-helpers'
import { notify, groupLog, debtOutstanding, settlePayout, settleWithdrawal, settleRefundTransfer, failTransfer, flagFraud, casRow, patchTxMetadata, claimTxMetaFlag } from '@/lib/failsafe-server'
import { recordLedger, cashInEntries, cashOutEntries, chargeInEntries } from '@/lib/ledger'
import { refundSlice, lateFeeSplit } from '@/lib/failsafe'
import { ghs } from '@/lib/failsafe'

const ok = () => new NextResponse('OK', { status: 200 })
const retry = () => new NextResponse('Retry', { status: 500 })
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function amountMatches(tx: any, eData: any): boolean {
  // Paystack amounts are in pesewas (minor units). Transfers may be
  // net of an early-withdrawal fee recorded in metadata.
  const expected = Number((tx.metadata as any)?.chargeTotal ?? (tx.metadata as any)?.netAmount ?? tx.amount)
  return eData.currency === 'GHS' &&
    Number.isInteger(eData.amount) &&
    eData.amount === Math.round(expected * 100)
}

export async function POST(req: NextRequest) {
  const sig = req.headers.get('x-paystack-signature') ?? ''
  const raw = await req.text()
  if (!Paystack.verifyWebhookSignature(raw, sig)) {
    console.error('[Paystack webhook] Invalid signature')
    return new NextResponse('Unauthorized', { status: 401 })
  }
  let event: any
  try { event = JSON.parse(raw) } catch { return new NextResponse('Bad JSON', { status: 400 }) }
  const supa = createServiceSupabase()
  const eData = event?.data ?? {}

  try {
    switch (event?.event) {
      case 'charge.success': return await onChargeSuccess(supa, eData)
      case 'charge.failed': {
        if (eData.reference) {
          await supa.from('transactions')
            .update({ status: 'failed', failed_at: new Date().toISOString() })
            .eq('provider_reference', eData.reference).eq('status', 'pending')
        }
        return ok()
      }
      case 'transfer.success': return await onTransferSuccess(supa, eData)
      case 'refund.processed': return await onRefundProcessed(supa, eData)
      case 'refund.failed':
      case 'refund.pending':
        return ok() // no state change until a refund actually processes
      case 'transfer.failed':
      case 'transfer.reversed': {
        if (!eData.reference) return ok()
        const { data: existing } = await supa.from('transactions')
          .select('*').eq('provider_reference', eData.reference).maybeSingle()
        if (!existing) return ok()
        if (existing.status === 'success') {
          // Reversal after success: money clawed back. Record debt,
          // freeze group, flag — never silently ignore.
          const { data: claimed } = await supa.from('transactions')
            .update({ status: 'reversed', failed_at: new Date().toISOString() })
            .eq('id', existing.id).eq('status', 'success').select('*').maybeSingle()
          if (claimed) await failTransfer(supa, claimed, true)
          return ok()
        }
        const { data: tx } = await supa.from('transactions')
          .update({ status: 'failed', failed_at: new Date().toISOString() })
          .eq('provider_reference', eData.reference)
          .in('status', ['pending', 'processing'])
          .select('*').maybeSingle()
        if (tx) await failTransfer(supa, tx, false)
        return ok()
      }
      case 'subscription.disable': {
        // Never trust an email prefix. Use explicit metadata, or an
        // exact profile-email lookup; otherwise drop the event.
        let userId: string | null = null
        const metaUid = eData.metadata?.userId ?? eData.subscription?.metadata?.userId
        if (typeof metaUid === 'string' && UUID_RE.test(metaUid)) {
          const { data } = await supa.from('users').select('id').eq('id', metaUid).maybeSingle()
          if (data) userId = data.id
        }
        if (!userId && typeof eData.customer?.email === 'string' && !eData.customer.email.endsWith('@susu.app')) {
          const { data } = await supa.from('users').select('id').eq('email', eData.customer.email.toLowerCase()).maybeSingle()
          if (data) userId = data.id
        }
        if (userId) {
          await supa.from('users').update({ is_premium: false, premium_plan: null }).eq('id', userId)
          await supa.from('group_members').update({ is_premium: false }).eq('user_id', userId)
          await supa.from('notifications').insert({
            user_id: userId, type: 'system', title: 'Premium Cancelled',
            body: 'Your Susu Premium subscription has been cancelled.',
          })
        } else {
          console.error('[Paystack webhook] subscription.disable with no safe user match; dropped')
        }
        return ok()
      }
      default:
        return ok()
    }
  } catch (e) {
    console.error('[Paystack webhook error]', e)
    return retry() // let Paystack redeliver
  }
}

/** Claim pending→processing. With allowFailed, a charge/transfer
 *  that Paystack reports successful AFTER we marked it failed is
 *  resurrected failed→processing and credited/settled — never a
 *  silent ack of money that actually moved. */
async function claim(supa: any, ref: string, allowFailed = false): Promise<{ tx?: any; response?: NextResponse }> {
  const { data: tx } = await supa.from('transactions')
    .update({ status: 'processing' })
    .eq('provider_reference', ref).eq('status', 'pending')
    .select().maybeSingle()
  if (tx) return { tx }
  if (allowFailed) {
    const { data: revived } = await supa.from('transactions')
      .update({ status: 'processing', failed_at: null })
      .eq('provider_reference', ref).eq('status', 'failed')
      .select().maybeSingle()
    if (revived) return { tx: revived }
  }
  const { data: existing } = await supa.from('transactions')
    .select('status').eq('provider_reference', ref).maybeSingle()
  if (!existing || existing.status === 'success' || existing.status === 'failed' || existing.status === 'refunded')
    return { response: ok() }
  return { response: retry() }
}

async function flagUnapplied(supa: any, tx: any, amount: number, why: string) {
  await flagFraud(supa, 'unapplied_payment',
    `${ghs(amount)} from ${tx.provider_reference} could not be applied (${why}). Refund due to member.`,
    { userId: tx.user_id, groupId: tx.group_id ?? undefined, sourceKey: `unapplied:${tx.provider_reference}` })
  await patchTxMetadata(supa, tx.id, { unapplied: true, excessAmount: amount })
  await notify(supa, tx.user_id, 'payment', 'Payment received — refund due',
    `${ghs(amount)} arrived but could not be applied (${why}). It is recorded as owed back to you; contact support via the Support page with reference ${tx.provider_reference}. Do not pay again.`)
}

async function finish(supa: any, tx: any, eData: any, handler: () => Promise<void>): Promise<NextResponse> {
  try {
    await handler()
  } catch (e) {
    console.error('[Paystack webhook handler]', e)
    await supa.from('transactions').update({ status: 'pending' })
      .eq('id', tx.id).eq('status', 'processing')
    return retry()
  }
  const { error } = await supa.from('transactions')
    .update({ status: 'success', confirmed_at: new Date().toISOString(), provider_tx_id: String(eData.id ?? tx.provider_tx_id ?? '') })
    .eq('id', tx.id).eq('status', 'processing')
  if (error) {
    await supa.from('transactions').update({ status: 'pending' }).eq('id', tx.id).eq('status', 'processing')
    return retry()
  }
  return ok()
}

async function onChargeSuccess(supa: any, eData: any): Promise<NextResponse> {
  const ref = eData.reference
  if (!ref || eData.status !== 'success') return ok()
  const { data: peek } = await supa.from('transactions').select('*')
    .eq('provider_reference', ref).maybeSingle()
  if (!peek) return ok()
  const peekMeta = (peek.metadata as any) ?? {}
  if (peek.status === 'success' && peekMeta.credited) return ok()
  if (['refunded', 'partially_refunded', 'reversed'].includes(peek.status)) {
    await flagUnapplied(supa, peek, Number(peek.amount), `charge succeeded after ${peek.status}`)
    return ok()
  }
  if (!amountMatches(peek, eData)) {
    console.error('[Paystack webhook] amount/currency mismatch', ref)
    if (peek.status === 'pending')
      await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() })
        .eq('id', peek.id).eq('status', 'pending')
    await flagUnapplied(supa, peek, Number(peek.amount), 'amount/currency mismatch')
    return ok()
  }
  if (peek.type === 'premium') {
    const plan = peekMeta.plan
    if ((plan !== 'monthly' && plan !== 'yearly') || Number(peek.amount) !== PREMIUM_PRICES[plan as 'monthly' | 'yearly']) {
      console.error('[Paystack webhook] premium amount does not match plan price', ref)
      if (peek.status === 'pending')
        await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() })
          .eq('id', peek.id).eq('status', 'pending')
      await flagUnapplied(supa, peek, Number(peek.amount), 'premium amount does not match plan')
      return ok()
    }
  }
  if (peek.status === 'success') {
    const { data: claimed } = await supa.from('transactions')
      .update({ status: 'processing' }).eq('id', peek.id).eq('status', 'success')
      .select().maybeSingle()
    if (!claimed) return retry()
    return finish(supa, claimed, eData, () => handleCharge(supa, claimed))
  }
  const { tx, response } = await claim(supa, ref, true)
  if (response) return response
  return finish(supa, tx, eData, () => handleCharge(supa, tx))
}

async function onTransferSuccess(supa: any, eData: any): Promise<NextResponse> {
  const ref = eData.reference
  if (!ref) return ok()
  if (eData.status && eData.status !== 'success') return ok()
  const { data: peek } = await supa.from('transactions').select('*')
    .eq('provider_reference', ref).maybeSingle()
  if (!peek) return ok()
  if (!amountMatches(peek, eData)) {
    console.error('[Paystack webhook] transfer amount/currency mismatch', ref)
    await flagFraud(supa, 'transfer_amount_mismatch',
      `Transfer ${ref} succeeded with a mismatched amount/currency; support review required.`,
      { userId: peek.user_id, groupId: peek.group_id ?? undefined, sourceKey: `flag:mismatch:${ref}` })
    return ok()
  }
  if (peek.status === 'success') {
    if (peek.type === 'payout') await settlePayout(supa, peek)
    else if (peek.type === 'withdrawal') await settleWithdrawal(supa, peek)
    else if (peek.type === 'refund') await settleRefundTransfer(supa, peek)
    return ok()
  }
  if (['refunded', 'partially_refunded', 'reversed'].includes(peek.status)) {
    await flagFraud(supa, 'transfer_success_after_reversal',
      `Transfer ${ref} reported success after ${peek.status}; support review required.`,
      { userId: peek.user_id, groupId: peek.group_id ?? undefined, sourceKey: `flag:late-success:${ref}` })
    return ok()
  }
  if (peek.type === 'payout' && peek.round_id) {
    const { data: others } = await supa.from('transactions').select('id,status')
      .eq('round_id', peek.round_id).eq('type', 'payout').neq('id', peek.id)
      .in('status', ['pending', 'processing', 'success'])
    if ((others?.length ?? 0) > 0 && peek.status === 'failed') {
      await supa.from('transactions').update({ status: 'success', confirmed_at: new Date().toISOString() })
        .eq('id', peek.id).eq('status', 'failed')
      await patchTxMetadata(supa, peek.id, { duplicatePayout: true })
      await supa.from('member_debts').insert({
        group_id: peek.group_id, member_id: (peek.metadata as any)?.memberId ?? null,
        user_id: peek.user_id, kind: 'correction', principal: Number(peek.amount),
        reason: `Duplicate payout ${ref} succeeded after being marked failed while another payout covered the round; amount must be repaid`,
        source_key: `duplicate-payout:${ref}`,
      }).then(() => null, () => null)
      await flagFraud(supa, 'duplicate_payout',
        `Payout ${ref} (${ghs(Number(peek.amount))}) succeeded after failure alongside another payout for the same round.`,
        { userId: peek.user_id, groupId: peek.group_id ?? undefined, sourceKey: `flag:duplicate-payout:${ref}` })
      if (peek.group_id) await supa.from('groups')
        .update({ frozen: true, frozen_reason: 'Duplicate payout detected; support review required' })
        .eq('id', peek.group_id)
      await notify(supa, peek.user_id, 'payment', 'Duplicate payout — repayment due',
        `A payout of ${ghs(Number(peek.amount))} that was marked failed has now landed, but this round was already paid. The duplicate is recorded as a debt to repay. Contact support via the Support page.`)
      return ok()
    }
  }
  const { tx, response } = await claim(supa, ref, true)
  if (response) return response
  return finish(supa, tx, eData, async () => {
    if (tx.type === 'withdrawal') {
      await settleWithdrawal(supa, tx)
    } else if (tx.type === 'payout') {
      await supa.from('transactions').update({ status: 'success', confirmed_at: new Date().toISOString() })
        .eq('id', tx.id).eq('status', 'processing')
      await settlePayout(supa, { ...tx, status: 'success' })
      if (await claimTxMetaFlag(supa, tx.id, 'notified')) {
        await supa.from('group_logs').insert({
          group_id: tx.group_id, user_id: tx.user_id, type: 'payout',
          text: `GHS ${Number(tx.amount).toFixed(2)} payout confirmed.`,
        })
        await notify(supa, tx.user_id, 'payout', '💰 Payout Sent',
          `GHS ${Number(tx.amount).toFixed(2)} has been sent to your mobile money account.`)
      }
    } else if (tx.type === 'refund') {
      await settleRefundTransfer(supa, tx)
    }
  })
}

async function handleCharge(supa: any, tx: any) {
  const meta = tx.metadata as any ?? {}
  const amount = round2(Number(tx.amount))
  switch (tx.type) {
    case 'contribution': {
      if (!tx.contribution_id || !meta.memberId) throw new Error('contribution tx missing ids')
      const { data: contrib } = await supa.from('round_contributions').select('*')
        .eq('id', tx.contribution_id).eq('member_id', meta.memberId).eq('round_id', tx.round_id).maybeSingle()
      if (!contrib) throw new Error('contribution row not found')
      if (!meta.credited) {
        const { data: roundRow } = await supa.from('rounds').select('status').eq('id', tx.round_id).maybeSingle()
        const roundOpen = roundRow?.status === 'open'
        // CAS loop on amount_paid: concurrent instalments add on top
        // of each other; applied is capped at what is still due.
        // Paying the contribution does NOT erase an applied late fee.
        const res = await casRow(supa, 'round_contributions', contrib.id, 'amount_paid', (row) => {
          const appliedNow = roundOpen
            ? Math.max(0, Math.min(amount, round2(Number(row.amount_due) - Number(row.amount_paid))))
            : 0
          if (appliedNow <= 0) return null
          const newPaid = round2(Number(row.amount_paid) + appliedNow)
          return {
            amount_paid: newPaid,
            cash_paid: round2(Number(row.cash_paid ?? 0) + appliedNow),
            ...(newPaid >= Number(row.amount_due) ? { paid_at: new Date().toISOString() } : {}),
          }
        })
        const beforePaid = round2(Number(res?.before?.amount_paid ?? contrib.amount_paid))
        const afterPaid = round2(Number(res?.row?.amount_paid ?? beforePaid))
        const applied = res?.applied ? round2(afterPaid - beforePaid) : 0
        const excess = round2(amount - applied)
        const reachedFull = beforePaid < Number(contrib.amount_due) && afterPaid >= Number(contrib.amount_due)
        await recordLedger(supa, {
          sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
          groupId: tx.group_id, userId: tx.user_id, memo: 'Contribution confirmed',
          entries: [
            { account: 'paystack_cash', debit: round2(amount + Number(meta.paymentFee ?? 0)) },
            { account: 'member_pot_liability', credit: applied },
            { account: 'unapplied_liability', credit: excess },
            { account: 'payment_fee_passthrough', credit: Number(meta.paymentFee ?? 0) },
          ],
        })
        if (excess > 0)
          await flagUnapplied(supa, tx, excess, `round ${roundRow?.status ?? 'unknown'} / already paid`)
        await patchTxMetadata(supa, tx.id,
          { credited: true, appliedAmount: applied, excessAmount: excess, countedFull: reachedFull })
        // Trust counters: total_contributed per payment, but
        // total_payments/on_time/streak ONLY when a round contribution
        // reaches full — dust instalments cannot farm proven status.
        const onTime = new Date().toISOString().split('T')[0] <= String(contrib.due_date)
        await casRow(supa, 'users', tx.user_id, 'total_contributed', (u) => ({
          total_contributed: round2(Number(u.total_contributed ?? 0) + amount),
          ...(reachedFull ? {
            total_payments: (u.total_payments ?? 0) + 1,
            on_time_payments: (u.on_time_payments ?? 0) + (onTime ? 1 : 0),
            streak: onTime ? (u.streak ?? 0) + 1 : 0,
          } : {}),
        }))
      }
      const { data: contribs } = await supa.from('round_contributions').select('amount_paid').eq('round_id', tx.round_id)
      const total = round2((contribs ?? []).reduce((s: number, c: any) => s + Number(c.amount_paid), 0))
      await supa.from('rounds').update({ total_collected: total }).eq('id', tx.round_id)
      await supa.rpc('recalculate_trust_score', { p_user_id: tx.user_id })
      if (await claimTxMetaFlag(supa, tx.id, 'notified')) {
        await supa.from('group_logs').insert({ group_id: tx.group_id, user_id: tx.user_id, type: 'contribution', text: `GHS ${amount.toFixed(2)} contribution confirmed.` })
        await notify(supa, tx.user_id, 'payment', '✅ Payment Confirmed', `GHS ${amount.toFixed(2)} contribution recorded.`)
      }
      break
    }
    case 'collateral': {
      if (!meta.memberId || !tx.group_id) throw new Error('collateral tx missing ids')
      const { data: member } = await supa.from('group_members').select('id,status')
        .eq('id', meta.memberId).eq('group_id', tx.group_id).eq('user_id', tx.user_id).maybeSingle()
      if (!member) throw new Error('collateral member mismatch')
      if (!meta.credited) {
        const res = await casRow(supa, 'group_members', meta.memberId, 'collateral_balance', (row) =>
          ['exited', 'forfeit'].includes(row.status) ? null : {
            collateral_paid: true,
            collateral_balance: round2(Number(row.collateral_balance ?? 0) + amount),
          })
        if (!res?.applied) {
          await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
            groupId: tx.group_id, userId: tx.user_id, memo: 'Stale collateral, refund due',
            entries: chargeInEntries(amount, Number(meta.paymentFee ?? 0), 'unapplied_liability') })
          await patchTxMetadata(supa, tx.id, { credited: true, excessAmount: amount })
          await flagUnapplied(supa, tx, amount, 'collateral paid after exit')
          break
        }
        await patchTxMetadata(supa, tx.id, { credited: true })
      }
      await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
        groupId: tx.group_id, userId: tx.user_id, memo: 'Collateral confirmed',
        entries: chargeInEntries(amount, Number(meta.paymentFee ?? 0), 'collateral_liability') }).catch(e => console.error('[ledger]', e))
      await supa.rpc('maybe_start_group', { p_group_id: tx.group_id })
      if (await claimTxMetaFlag(supa, tx.id, 'notified'))
        await notify(supa, tx.user_id, 'payment', '✅ Collateral Paid', `Your GHS ${amount.toFixed(2)} collateral has been confirmed.`)
      break
    }
    case 'upfront': {
      if (!meta.memberId || !tx.group_id) throw new Error('upfront tx missing ids')
      if (!meta.credited) {
        const res = await casRow(supa, 'group_members', meta.memberId, 'collateral_balance', (row) =>
          row.status !== 'pending_payment' ? null : {
            collateral_paid: true,
            collateral_balance: round2(Number(row.collateral_balance ?? 0) + Number(meta.collateralDue ?? 0)),
            prepaid_balance: round2(Number(row.prepaid_balance ?? 0) + Number(meta.firstContribution ?? 0)),
            status: 'active',
          })
        if (!res) throw new Error('upfront member not found')
        if (!res.applied) {
          await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
            groupId: tx.group_id, userId: tx.user_id, memo: 'Stale upfront, refund due',
            entries: chargeInEntries(amount, Number(meta.paymentFee ?? 0), 'unapplied_liability') })
          await patchTxMetadata(supa, tx.id, { credited: true, excessAmount: amount })
          await flagUnapplied(supa, tx, amount, `upfront paid while member ${res.row.status}`)
          break
        }
        await patchTxMetadata(supa, tx.id, { credited: true })
      }
      await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
        groupId: tx.group_id, userId: tx.user_id, memo: 'Upfront confirmed',
        entries: [
          { account: 'paystack_cash', debit: round2(amount + Number(meta.paymentFee ?? 0)) },
          { account: 'collateral_liability', credit: Number(meta.collateralDue ?? 0) },
          { account: 'member_pot_liability', credit: round2(amount - Number(meta.collateralDue ?? 0)) },
          { account: 'payment_fee_passthrough', credit: Number(meta.paymentFee ?? 0) },
        ] }).catch(e => console.error('[ledger]', e))
      await supa.rpc('maybe_start_group', { p_group_id: tx.group_id })
      if (await claimTxMetaFlag(supa, tx.id, 'notified')) {
        await notify(supa, tx.user_id, 'payment', '✅ Upfront Paid — Spot Active',
          `${ghs(amount)} confirmed (collateral ${ghs(Number(meta.collateralDue ?? 0))} + first contribution ${ghs(Number(meta.firstContribution ?? 0))}). Your spot is now active.`)
        await groupLog(supa, tx.group_id, tx.user_id, 'join', 'Member paid upfront (collateral + first contribution); spot active.')
      }
      break
    }
    case 'debt_repayment': {
      if (!meta.debtId) throw new Error('debt repayment missing debtId')
      if (!meta.credited) {
        const res = await casRow(supa, 'member_debts', meta.debtId, 'repaid', (row) => {
          const appliedNow = Math.min(amount, debtOutstanding(row))
          if (appliedNow <= 0) return null
          const repaid = round2(Number(row.repaid) + appliedNow)
          const cleared = round2(Number(row.principal) - Number(row.seized_offset) - repaid) <= 0
          return { repaid, status: cleared ? 'cleared' : 'open',
            cleared_at: cleared ? new Date().toISOString() : null }
        })
        if (!res) throw new Error('debt not found')
        const debt = res.row
        const applied = res.applied ? round2(Number(debt.repaid) - Number(res.before.repaid)) : 0
        const excess = round2(amount - applied)
        const cleared = debtOutstanding(debt) <= 0
        await supa.from('debt_repayments').insert({
          debt_id: debt.id, user_id: tx.user_id, transaction_id: tx.id,
          amount: applied > 0 ? applied : amount, status: 'success',
          idempotency_key: `repay:${tx.provider_reference}`,
        }).then(() => null, () => null)
        if (debt.member_id) {
          const { data: openForMember } = await supa.from('member_debts')
            .select('principal,seized_offset,repaid').eq('member_id', debt.member_id).eq('status', 'open')
          await supa.from('group_members').update({
            debt: round2((openForMember ?? []).reduce((s: number, d: any) => s + debtOutstanding(d), 0)),
          }).eq('id', debt.member_id)
        }
        const { data: open } = await supa.from('member_debts').select('id,principal,seized_offset,repaid')
          .eq('user_id', tx.user_id).eq('status', 'open')
        const stillOwed = (open ?? []).reduce((sum: number, d: any) => sum + debtOutstanding(d), 0)
        if (stillOwed <= 0)
          await supa.from('group_members').update({ default_flag: false })
            .eq('user_id', tx.user_id).eq('default_flag', true)
        await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
          groupId: tx.group_id, userId: tx.user_id, memo: 'Debt repayment confirmed',
          entries: [
            { account: 'paystack_cash', debit: round2(amount + Number(meta.paymentFee ?? 0)) },
            { account: 'member_pot_liability', credit: applied },
            { account: 'unapplied_liability', credit: excess },
            { account: 'payment_fee_passthrough', credit: Number(meta.paymentFee ?? 0) },
          ] }).catch(e => console.error('[ledger]', e))
        await patchTxMetadata(supa, tx.id, { credited: true, appliedAmount: applied, excessAmount: excess })
        if (excess > 0) await flagUnapplied(supa, tx, excess, 'debt already cleared / overpayment')
        await notify(supa, tx.user_id, 'payment', cleared ? '✅ Debt Cleared' : '✅ Debt Repayment Recorded',
          cleared ? `Your ${ghs(amount)} repayment cleared this debt. Your standing is restored — you can join new groups again.`
                  : `${ghs(amount)} repayment recorded. Keep going to clear the rest.`)
        if (tx.group_id) await groupLog(supa, tx.group_id, tx.user_id, 'info',
          `Debt repayment of ${ghs(amount)} recorded${cleared ? ' — debt cleared, standing restored' : ''}.`)
      }
      break
    }
    case 'premium': {
      const plan = meta.plan as 'monthly' | 'yearly'
      if (!meta.credited) {
        let expires = ''
        for (let attempt = 0; attempt < 6 && !expires; attempt++) {
          const { data: u } = await supa.from('users')
            .select('premium_expires_at,is_premium').eq('id', tx.user_id).maybeSingle()
          const base = u?.is_premium && u.premium_expires_at && new Date(u.premium_expires_at) > new Date()
            ? new Date(u.premium_expires_at).getTime() : Date.now()
          const next = new Date(base + (plan === 'yearly' ? 365 : 30) * 24 * 60 * 60 * 1000).toISOString()
          let q = supa.from('users')
            .update({ is_premium: true, premium_plan: plan, premium_expires_at: next })
            .eq('id', tx.user_id)
          q = u?.premium_expires_at
            ? q.eq('premium_expires_at', u.premium_expires_at)
            : q.is('premium_expires_at', null)
          const { data: claimed } = await q.select('id').maybeSingle()
          if (claimed) expires = next
        }
        if (!expires) throw new Error('premium extension contention')
        await supa.from('group_members').update({ is_premium: true }).eq('user_id', tx.user_id)
        const { data: existingRev } = await supa.from('platform_revenue').select('id').eq('source_tx_id', tx.id).maybeSingle()
        if (!existingRev) {
          await supa.from('platform_revenue').insert({
            type: 'premium', amount, source_user_id: tx.user_id, source_tx_id: tx.id,
            metadata: { plan, expires },
          }).then(() => null, () => null)
        }
        await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
          userId: tx.user_id, memo: 'Premium confirmed',
          entries: cashInEntries(amount, 'platform_revenue') }).catch(e => console.error('[ledger]', e))
        await patchTxMetadata(supa, tx.id, { credited: true })
      }
      if (await claimTxMetaFlag(supa, tx.id, 'notified'))
        await notify(supa, tx.user_id, 'system', '⭐ Premium Activated!',
          `Your ${plan} subscription is active. Enjoy early withdrawals, 0% payout fees, and AI advice!`)
      break
    }
    case 'late_fee': {
      if (!meta.credited) {
        // Paying the late fee reduces late_fee_applied (the outstanding
        // fee) via CAS; excess over the outstanding fee is refund-due.
        let appliedFee = amount
        const contribId = tx.contribution_id
          ?? (await supa.from('round_contributions').select('id')
            .eq('round_id', tx.round_id).eq('member_id', meta.memberId).maybeSingle()).data?.id
        if (contribId) {
          const res = await casRow(supa, 'round_contributions', contribId, 'late_fee_applied', (row) => {
            const reduce = Math.min(amount, round2(Number(row.late_fee_applied ?? 0)))
            if (reduce <= 0) return null
            return { late_fee_applied: round2(Number(row.late_fee_applied) - reduce) }
          })
          appliedFee = res?.applied
            ? round2(Number(res.before.late_fee_applied) - Number(res.row.late_fee_applied)) : 0
        }
        const excess = round2(amount - appliedFee)
        const { potShare: appliedPot, platformShare: appliedPlatform } = lateFeeSplit(appliedFee)
        await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
          groupId: tx.group_id, userId: tx.user_id, memo: 'Late fee confirmed (50% pot / 50% platform)',
          entries: [
            { account: 'paystack_cash', debit: round2(amount + Number(meta.paymentFee ?? 0)) },
            { account: 'member_pot_liability', credit: appliedPot },
            { account: 'platform_revenue', credit: appliedPlatform },
            { account: 'unapplied_liability', credit: excess },
            { account: 'payment_fee_passthrough', credit: Number(meta.paymentFee ?? 0) },
          ] }).catch(e => console.error('[ledger]', e))
        if (tx.round_id && appliedPot > 0)
          await casRow(supa, 'rounds', tx.round_id, 'late_fee_pot_credit', (row) => ({
            late_fee_pot_credit: round2(Number(row.late_fee_pot_credit ?? 0) + appliedPot),
          }))
        if (appliedPlatform > 0) {
          const { data: existingRev } = await supa.from('platform_revenue').select('id').eq('source_tx_id', tx.id).maybeSingle()
          if (!existingRev) await supa.from('platform_revenue').insert({
            type: 'late_fee', amount: appliedPlatform, source_user_id: tx.user_id,
            source_group_id: tx.group_id, source_tx_id: tx.id,
            metadata: { kind: 'late_fee_platform_share', grossAmount: amount, potShare: appliedPot },
          }).then(() => null, () => null)
        }
        await patchTxMetadata(supa, tx.id, { credited: true, appliedAmount: appliedFee,
          excessAmount: excess, lateFeePotShare: appliedPot, lateFeePlatformShare: appliedPlatform })
        if (excess > 0) await flagUnapplied(supa, tx, excess, 'late fee already paid / not outstanding')
      }
      if (await claimTxMetaFlag(supa, tx.id, 'notified')) {
        await supa.from('group_logs').insert({ group_id: tx.group_id, user_id: tx.user_id, type: 'late_fee', text: `Late fee GHS ${amount.toFixed(2)} paid.` })
        await notify(supa, tx.user_id, 'payment', '✅ Late Fee Paid', `GHS ${amount.toFixed(2)} late fee recorded.`)
      }
      break
    }
    default:
      console.error('[Paystack webhook] unexpected charge type', tx.type)
  }
}

async function onRefundProcessed(supa: any, eData: any): Promise<NextResponse> {
  const ref = eData.transaction_reference ?? eData.transaction?.reference ?? eData.reference
  if (!ref) return ok()
  const { data: tx } = await supa.from('transactions').select('*')
    .eq('provider_reference', ref).maybeSingle()
  if (!tx) return ok()
  if (eData.currency && eData.currency !== 'GHS') return ok()
  const meta = tx.metadata as any ?? {}
  const chargeTotal = Number(meta.chargeTotal ?? tx.amount)
  // Resumable dedupe: the claim below stores refundPending in
  // metadata; if we crashed after claiming but before reversing, a
  // replay resumes the stored slice instead of acking it away.
  let slice: number, cumulative: number, fullyRefunded: boolean, eventId: string
  const pending = meta.refundPending
  if (pending && Number(pending.slice) > 0) {
    slice = Number(pending.slice); cumulative = Number(pending.cumulative)
    fullyRefunded = !!pending.fullyRefunded; eventId = String(pending.eventId ?? '')
  } else {
    if (tx.status === 'refunded') return ok()
    eventId = String(eData.id ?? eData.refund_reference ?? '')
    const seen: string[] = Array.isArray(meta.refundEventIds) ? meta.refundEventIds : []
    if (eventId && seen.includes(eventId)) return ok()
    const refundAmount = Number.isInteger(eData.amount)
      ? round2(eData.amount / 100) : round2(Number(tx.amount))
    const computed = refundSlice({
      txAmount: chargeTotal,
      alreadyRefunded: Number(tx.refunded_amount ?? 0),
      refundAmount,
    })
    slice = computed.slice; cumulative = computed.cumulative; fullyRefunded = computed.fullyRefunded
    if (slice <= 0) return ok()
    // Claim after reversal-safe: conditional on refunded_amount, and
    // metadata merged from the freshest row so credited/appliedAmount
    // survive. refundPending makes the reversal resumable.
    const { data: freshTx } = await supa.from('transactions').select('metadata').eq('id', tx.id).maybeSingle()
    const freshMeta = (freshTx?.metadata as any) ?? meta
    const freshSeen: string[] = Array.isArray(freshMeta.refundEventIds) ? freshMeta.refundEventIds : []
    const { data: claimed } = await supa.from('transactions')
      .update({
        refunded_amount: cumulative,
        status: fullyRefunded ? 'refunded' : 'partially_refunded',
        metadata: { ...freshMeta,
          refundEventIds: eventId ? [...freshSeen, eventId] : freshSeen,
          refundPending: { slice, cumulative, fullyRefunded, eventId } },
      })
      .eq('id', tx.id).eq('refunded_amount', Number(tx.refunded_amount ?? 0))
      .in('status', ['success', 'pending', 'processing', 'partially_refunded', 'failed'])
      .select('id').maybeSingle()
    if (!claimed) return retry() // concurrent refund event; redeliver
  }

  // Obligation part of the refunded slice (rest is the payment fee).
  const baseSlice = chargeTotal > 0 ? round2(slice * Number(tx.amount) / chargeTotal) : slice
  const feeSlice = round2(slice - baseSlice)
  try {
    if (tx.type === 'contribution' && meta.credited && tx.contribution_id) {
      const appliedSlice = Math.min(baseSlice, Number(meta.appliedAmount ?? tx.amount))
      const { data: roundRow } = tx.round_id
        ? await supa.from('rounds').select('status').eq('id', tx.round_id).maybeSingle()
        : { data: null }
      const afterPayout = ['paid_out', 'payout_pending'].includes(roundRow?.status ?? '')
      if (afterPayout && appliedSlice > 0) {
        // Refund after payout: the pot already left. Record a debt
        // for the clawed-back slice, freeze the group, flag it —
        // never silently shrink a paid-out round.
        await supa.from('member_debts').insert({
          group_id: tx.group_id, member_id: meta.memberId ?? null, user_id: tx.user_id,
          kind: 'correction', principal: appliedSlice,
          reason: `Contribution ${ref} refunded after the round was paid out; amount must be repaid to the pot`,
          source_key: `refund-after-payout:${ref}:${cumulative}`,
        }).then(() => null, () => null)
        if (meta.memberId) await supa.from('group_members')
          .update({ default_flag: true }).eq('id', meta.memberId)
        await flagFraud(supa, 'refund_after_payout',
          `Contribution ${ref} refunded ${ghs(appliedSlice)} after payout; debt recorded and group frozen.`,
          { userId: tx.user_id, groupId: tx.group_id ?? undefined, sourceKey: `flag:refund-after-payout:${ref}:${cumulative}` })
        if (tx.group_id) await supa.from('groups')
          .update({ frozen: true, frozen_reason: 'A contribution was refunded after payout; support review required' })
          .eq('id', tx.group_id)
        await notify(supa, tx.user_id, 'payment', 'Refund after payout — debt recorded',
          `Your ${ghs(slice)} refund landed after this round was already paid out, so ${ghs(appliedSlice)} is recorded as a debt to repay to the pot. Contact support via the Support page.`)
      } else if (appliedSlice > 0) {
        await casRow(supa, 'round_contributions', tx.contribution_id, 'amount_paid', (row) => ({
          amount_paid: Math.max(0, round2(Number(row.amount_paid) - appliedSlice)),
          cash_paid: Math.max(0, round2(Number(row.cash_paid ?? 0) - appliedSlice)),
        }))
        const { data: contribs } = await supa.from('round_contributions')
          .select('cash_paid').eq('round_id', tx.round_id)
        await supa.from('rounds').update({
          total_collected: round2((contribs ?? []).reduce((sum: number, c: any) => sum + Number(c.cash_paid ?? 0), 0)),
        }).eq('id', tx.round_id)
      }
      if (fullyRefunded) {
        const countedFull = meta.countedFull === true || meta.countedFull === undefined
        await casRow(supa, 'users', tx.user_id, 'total_contributed', (u) => ({
          total_contributed: Math.max(0, round2(Number(u.total_contributed ?? 0) - Number(tx.amount))),
          ...(countedFull ? {
            total_payments: Math.max(0, (u.total_payments ?? 0) - 1),
            on_time_payments: Math.min(Math.max(0, (u.total_payments ?? 0) - 1), u.on_time_payments ?? 0),
          } : {}),
        }))
        await supa.rpc('recalculate_trust_score', { p_user_id: tx.user_id })
      }
    } else if (tx.type === 'premium' && meta.credited && fullyRefunded) {
      // Only revoke if no other successful premium purchase stands.
      const { data: others } = await supa.from('transactions').select('id')
        .eq('user_id', tx.user_id).eq('type', 'premium').eq('status', 'success')
        .neq('id', tx.id).limit(1)
      if ((others?.length ?? 0) === 0) {
        await supa.from('users').update({ is_premium: false, premium_plan: null, premium_expires_at: null }).eq('id', tx.user_id)
        await supa.from('group_members').update({ is_premium: false }).eq('user_id', tx.user_id)
      }
      const { data: rev } = await supa.from('platform_revenue').select('id,amount').eq('source_tx_id', tx.id).maybeSingle()
      if (rev) {
        const left = round2(Number(rev.amount) - baseSlice)
        if (left <= 0) await supa.from('platform_revenue').delete().eq('id', rev.id)
        else await supa.from('platform_revenue').update({ amount: left }).eq('id', rev.id)
      }
    } else if (tx.type === 'collateral' && meta.memberId && meta.credited) {
      await casRow(supa, 'group_members', meta.memberId, 'collateral_balance', (row) => {
        const balance = Math.max(0, round2(Number(row.collateral_balance ?? 0) - baseSlice))
        return { collateral_balance: balance, collateral_paid: balance > 0 }
      })
    } else if (tx.type === 'upfront' && meta.memberId && meta.credited) {
      const ratio = Number(tx.amount) > 0 ? baseSlice / Number(tx.amount) : 0
      await casRow(supa, 'group_members', meta.memberId, 'collateral_balance', (row) => ({
        collateral_balance: Math.max(0, round2(Number(row.collateral_balance ?? 0) - Number(meta.collateralDue ?? 0) * ratio)),
        prepaid_balance: Math.max(0, round2(Number(row.prepaid_balance ?? 0) - Number(meta.firstContribution ?? 0) * ratio)),
        ...(fullyRefunded ? { collateral_paid: false, status: 'pending_payment' } : {}),
      }))
    } else if (tx.type === 'debt_repayment' && meta.debtId && meta.credited) {
      const res = await casRow(supa, 'member_debts', meta.debtId, 'repaid', (row) => {
        const repaid = Math.max(0, round2(Number(row.repaid) - baseSlice))
        const outstanding = round2(Number(row.principal) - Number(row.seized_offset) - repaid)
        return { repaid, status: outstanding > 0 ? 'open' : 'cleared',
          cleared_at: outstanding > 0 ? null : row.cleared_at }
      })
      if (res?.row?.member_id)
        await supa.from('group_members')
          .update({ default_flag: debtOutstanding(res.row) > 0 }).eq('id', res.row.member_id)
    }
    if (tx.type === 'late_fee' && meta.credited) {
      // Reverse both shares AND restore the outstanding late fee.
      const { potShare, platformShare } = lateFeeSplit(baseSlice)
      if (tx.round_id && potShare > 0)
        await casRow(supa, 'rounds', tx.round_id, 'late_fee_pot_credit', (row) => ({
          late_fee_pot_credit: Math.max(0, round2(Number(row.late_fee_pot_credit ?? 0) - potShare)),
        }))
      const contribId = tx.contribution_id
        ?? (await supa.from('round_contributions').select('id')
          .eq('round_id', tx.round_id).eq('member_id', meta.memberId).maybeSingle()).data?.id
      if (contribId && baseSlice > 0)
        await casRow(supa, 'round_contributions', contribId, 'late_fee_applied', (row) => ({
          late_fee_applied: round2(Number(row.late_fee_applied ?? 0) + baseSlice),
        }))
      const { data: rev } = await supa.from('platform_revenue').select('id,amount').eq('source_tx_id', tx.id).maybeSingle()
      if (rev) {
        const left = round2(Number(rev.amount) - platformShare)
        if (left <= 0) await supa.from('platform_revenue').delete().eq('id', rev.id)
        else await supa.from('platform_revenue').update({ amount: left }).eq('id', rev.id)
      }
    }
    await recordLedger(supa, {
      sourceKey: `refund:${tx.provider_reference}:${cumulative}`,
      transactionId: tx.id, groupId: tx.group_id, userId: tx.user_id,
      memo: `Refund processed (${fullyRefunded ? 'full' : 'partial'})`,
      entries: tx.type === 'late_fee' ? [
        { account: 'member_pot_liability', debit: lateFeeSplit(baseSlice).potShare },
        { account: 'platform_revenue', debit: lateFeeSplit(baseSlice).platformShare },
        { account: 'payment_fee_passthrough', debit: feeSlice },
        { account: 'paystack_cash', credit: slice },
      ] : [
        { account: tx.type === 'collateral' || tx.type === 'upfront' ? 'collateral_liability'
          : tx.type === 'premium' ? 'platform_revenue' : 'member_pot_liability',
          debit: baseSlice },
        { account: 'payment_fee_passthrough', debit: feeSlice },
        { account: 'paystack_cash', credit: slice },
      ],
    }).catch(e => console.error('[ledger refund]', e))
    await patchTxMetadata(supa, tx.id, {
      refundPending: null, refundAppliedCumulative: cumulative,
      credited: fullyRefunded ? false : meta.credited, refunded: fullyRefunded,
    })
    await notify(supa, tx.user_id, 'payment', '↩️ Payment Refunded',
      `GHS ${slice.toFixed(2)} of your GHS ${chargeTotal.toFixed(2)} ${tx.type} payment has been refunded${fullyRefunded ? ' and any credit reversed' : ' (partial refund; the rest stays applied)'}.`)
  } catch (e) {
    console.error('[Paystack webhook refund reversal]', e)
    return retry() // refundPending stays stored; replay resumes it
  }
  return ok()
}
