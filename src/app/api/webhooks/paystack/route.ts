import { NextRequest, NextResponse } from 'next/server'
import { createServiceSupabase } from '@/lib/supabase/service'
import { Paystack } from '@/lib/services'
import { PREMIUM_PRICES, round2 } from '@/lib/api-helpers'
import { notify, groupLog, debtOutstanding, settlePayout, failTransfer, flagFraud } from '@/lib/failsafe-server'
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

/** Claim pending→processing. Returns tx, or a Response to send. */
async function claim(supa: any, ref: string): Promise<{ tx?: any; response?: NextResponse }> {
  const { data: tx } = await supa.from('transactions')
    .update({ status: 'processing' })
    .eq('provider_reference', ref).eq('status', 'pending')
    .select().maybeSingle()
  if (tx) return { tx }
  const { data: existing } = await supa.from('transactions')
    .select('status').eq('provider_reference', ref).maybeSingle()
  if (!existing || existing.status === 'success' || existing.status === 'failed' || existing.status === 'refunded')
    return { response: ok() } // unknown or already terminal: idempotent ack
  return { response: retry() } // processing elsewhere: redeliver later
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
  if (!peek || peek.status === 'success') return ok()
  if (!amountMatches(peek, eData)) {
    console.error('[Paystack webhook] amount/currency mismatch', ref)
    await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() })
      .eq('id', peek.id).eq('status', 'pending')
    return ok() // redelivery cannot fix a mismatched amount
  }
  if (peek.type === 'premium') {
    const plan = (peek.metadata as any)?.plan
    if ((plan !== 'monthly' && plan !== 'yearly') || Number(peek.amount) !== PREMIUM_PRICES[plan as 'monthly' | 'yearly']) {
      console.error('[Paystack webhook] premium amount does not match plan price', ref)
      await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() })
        .eq('id', peek.id).eq('status', 'pending')
      return ok()
    }
  }
  const { tx, response } = await claim(supa, ref)
  if (response) return response
  return finish(supa, tx, eData, () => handleCharge(supa, tx))
}

async function onTransferSuccess(supa: any, eData: any): Promise<NextResponse> {
  const ref = eData.reference
  if (!ref) return ok()
  if (eData.status && eData.status !== 'success') return ok()
  const { data: peek } = await supa.from('transactions').select('*')
    .eq('provider_reference', ref).maybeSingle()
  if (!peek || peek.status === 'success') return ok()
  if (!amountMatches(peek, eData)) {
    console.error('[Paystack webhook] transfer amount/currency mismatch', ref)
    return ok()
  }
  const { tx, response } = await claim(supa, ref)
  if (response) return response
  return finish(supa, tx, eData, async () => {
    const meta = tx.metadata as any ?? {}
    if (tx.type === 'withdrawal' && tx.round_id && meta.memberId) {
      const { error } = await supa.from('early_withdrawals').upsert({
        round_id: tx.round_id, member_id: meta.memberId,
        transaction_id: tx.id, amount: tx.amount, note: tx.note ?? null,
      }, { onConflict: 'transaction_id' })
      if (error) throw error
      if (meta.memberId) await supa.from('group_members').update({ has_collected: true }).eq('id', meta.memberId)
      const wdFee = Number(meta.fee ?? 0)
      const wdNet = Number(meta.netAmount ?? tx.amount)
      await recordLedger(supa, {
        sourceKey: `withdrawal:${tx.provider_reference}`, transactionId: tx.id,
        groupId: tx.group_id, userId: tx.user_id, memo: 'Early withdrawal settled (net + fee)',
        entries: [
          { account: 'member_pot_liability', debit: Number(tx.amount) },
          { account: 'paystack_cash', credit: wdNet },
          { account: 'platform_revenue', credit: wdFee },
        ],
      }).catch(e => console.error('[ledger withdrawal]', e))
      if (wdFee > 0) {
        const { data: existingRev } = await supa.from('platform_revenue').select('id').eq('source_tx_id', tx.id).maybeSingle()
        if (!existingRev) await supa.from('platform_revenue').insert({
          type: 'commission', amount: wdFee, source_user_id: tx.user_id,
          source_group_id: tx.group_id, source_tx_id: tx.id,
          metadata: { kind: 'early_withdrawal_fee', grossAmount: Number(tx.amount) },
        })
      }
      if (!meta.notified) {
        await supa.from('group_logs').insert({
          group_id: tx.group_id, user_id: tx.user_id, type: 'withdrawal',
          text: `Early withdrawal of GHS ${Number(tx.amount).toFixed(2)} confirmed.${tx.note ? ` Note: ${tx.note}` : ''}`,
        })
        await supa.from('notifications').insert({
          user_id: tx.user_id, type: 'payout', title: '✅ Withdrawal Sent',
          body: `GHS ${Number(tx.amount).toFixed(2)} has been sent to your mobile money account.`,
        })
        await supa.from('transactions').update({ metadata: { ...meta, notified: true } }).eq('id', tx.id)
      }
    } else if (tx.type === 'payout') {
      // Settlement (round advance, commission, ledger) happens here,
      // on confirmed success — never at initiation. finish() marks
      // tx success after this handler, so settle via a status flip:
      await supa.from('transactions').update({ status: 'success', confirmed_at: new Date().toISOString() })
        .eq('id', tx.id).eq('status', 'processing')
      await settlePayout(supa, { ...tx, status: 'success' })
      if (!meta.notified) {
        await supa.from('group_logs').insert({
          group_id: tx.group_id, user_id: tx.user_id, type: 'payout',
          text: `GHS ${Number(tx.amount).toFixed(2)} payout confirmed.`,
        })
        await supa.from('notifications').insert({
          user_id: tx.user_id, type: 'payout', title: '💰 Payout Sent',
          body: `GHS ${Number(tx.amount).toFixed(2)} has been sent to your mobile money account.`,
        })
        await supa.from('transactions').update({ metadata: { ...meta, notified: true } }).eq('id', tx.id)
      }
    } else if (tx.type === 'refund') {
      await recordLedger(supa, {
        sourceKey: `refund-out:${tx.provider_reference}`, transactionId: tx.id,
        groupId: tx.group_id, userId: tx.user_id, memo: 'Collateral refund settled',
        entries: cashOutEntries(Number(tx.amount), 'collateral_liability'),
      }).catch(e => console.error('[ledger refund]', e))
      if (!meta.notified) {
      await supa.from('notifications').insert({
        user_id: tx.user_id, type: 'payment', title: '✅ Refund Sent',
        body: `GHS ${Number(tx.amount).toFixed(2)} has been refunded to your mobile money account.`,
      })
      await supa.from('transactions').update({ metadata: { ...meta, notified: true } }).eq('id', tx.id)
      }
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
        const applied = roundRow?.status === 'open'
          ? Math.max(0, Math.min(amount, round2(Number(contrib.amount_due) - Number(contrib.amount_paid))))
          : 0
        const excess = round2(amount - applied)
        const newPaid = round2(Number(contrib.amount_paid) + applied)
        const { error } = await supa.from('round_contributions')
          .update({
            amount_paid: newPaid,
            cash_paid: round2(Number(contrib.cash_paid ?? 0) + applied),
            paid_at: new Date().toISOString(),
            ...(newPaid >= Number(contrib.amount_due) ? { late_fee_applied: 0 } : {}),
          }).eq('id', contrib.id)
        if (error) throw error
        await recordLedger(supa, {
          sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
          groupId: tx.group_id, userId: tx.user_id, memo: 'Contribution confirmed',
          entries: chargeInEntries(amount, Number(meta.paymentFee ?? 0), excess > 0 ? 'unapplied_liability' : 'member_pot_liability'),
        })
        if (excess > 0) {
          await flagFraud(supa, 'unapplied_payment',
            `${ghs(excess)} of contribution ${tx.provider_reference} could not be applied (round ${roundRow?.status ?? 'unknown'} / already paid). Refund due to member.`,
            { userId: tx.user_id, groupId: tx.group_id ?? undefined, sourceKey: `unapplied:${tx.provider_reference}` })
          await notify(supa, tx.user_id, 'payment', 'Payment received — refund due',
            `${ghs(amount)} arrived but ${ghs(excess)} could not be applied to that round. It is recorded as owed back to you; contact support via the Support page with reference ${tx.provider_reference}. Do not pay again.`)
        }
        await supa.from('transactions').update({ metadata: { ...meta, credited: true, appliedAmount: applied, excessAmount: excess } }).eq('id', tx.id)
        // Maintain trust-score counters exactly once per transaction.
        const { data: u } = await supa.from('users')
          .select('total_contributed,total_payments,on_time_payments,streak').eq('id', tx.user_id).maybeSingle()
        if (u) {
          const onTime = new Date().toISOString().split('T')[0] <= String(contrib.due_date)
          await supa.from('users').update({
            total_contributed: round2(Number(u.total_contributed ?? 0) + amount),
            total_payments: (u.total_payments ?? 0) + 1,
            on_time_payments: (u.on_time_payments ?? 0) + (onTime ? 1 : 0),
            streak: onTime ? (u.streak ?? 0) + 1 : 0,
          }).eq('id', tx.user_id)
        }
      }
      const { data: contribs } = await supa.from('round_contributions').select('amount_paid').eq('round_id', tx.round_id)
      const total = round2((contribs ?? []).reduce((s: number, c: any) => s + Number(c.amount_paid), 0))
      await supa.from('rounds').update({ total_collected: total }).eq('id', tx.round_id)
      await supa.rpc('recalculate_trust_score', { p_user_id: tx.user_id })
      if (!meta.notified) {
        await supa.from('group_logs').insert({ group_id: tx.group_id, user_id: tx.user_id, type: 'contribution', text: `GHS ${amount.toFixed(2)} contribution confirmed.` })
        await supa.from('notifications').insert({ user_id: tx.user_id, type: 'payment', title: '✅ Payment Confirmed', body: `GHS ${amount.toFixed(2)} contribution recorded.` })
        await supa.from('transactions').update({ metadata: { ...meta, credited: true, notified: true } }).eq('id', tx.id)
      }
      break
    }
    case 'collateral': {
      if (!meta.memberId || !tx.group_id) throw new Error('collateral tx missing ids')
      const { data: member } = await supa.from('group_members').select('id,status')
        .eq('id', meta.memberId).eq('group_id', tx.group_id).eq('user_id', tx.user_id).maybeSingle()
      if (!member) throw new Error('collateral member mismatch')
      if (['exited','forfeit'].includes(member.status)) {
        await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
          groupId: tx.group_id, userId: tx.user_id, memo: 'Stale collateral, refund due',
          entries: chargeInEntries(amount, Number(meta.paymentFee ?? 0), 'unapplied_liability') })
        await flagFraud(supa, 'unapplied_payment', `Stale collateral ${tx.provider_reference} paid after exit; refund due.`,
          { userId: tx.user_id, groupId: tx.group_id ?? undefined, sourceKey: `unapplied:${tx.provider_reference}` })
        await supa.from('transactions').update({ metadata: { ...meta, credited: true, excessAmount: amount } }).eq('id', tx.id)
        break
      }
      if (!meta.credited) {
        const { data: m } = await supa.from('group_members')
          .select('collateral_balance').eq('id', meta.memberId).maybeSingle()
        await supa.from('group_members').update({
          collateral_paid: true,
          collateral_balance: round2(Number(m?.collateral_balance ?? 0) + amount),
        }).eq('id', meta.memberId)
        await supa.from('transactions').update({ metadata: { ...meta, credited: true } }).eq('id', tx.id)
      }
      await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
        groupId: tx.group_id, userId: tx.user_id, memo: 'Collateral confirmed',
        entries: chargeInEntries(amount, Number(meta.paymentFee ?? 0), 'collateral_liability') }).catch(e => console.error('[ledger]', e))
      await supa.rpc('maybe_start_group', { p_group_id: tx.group_id })
      if (!meta.notified) {
        await supa.from('notifications').insert({ user_id: tx.user_id, type: 'payment', title: '✅ Collateral Paid', body: `Your GHS ${amount.toFixed(2)} collateral has been confirmed.` })
        await supa.from('transactions').update({ metadata: { ...meta, credited: true, notified: true } }).eq('id', tx.id)
      }
      break
    }
    case 'upfront': {
      if (!meta.memberId || !tx.group_id) throw new Error('upfront tx missing ids')
      if (!meta.credited) {
        const { data: m } = await supa.from('group_members')
          .select('collateral_balance,prepaid_balance,status').eq('id', meta.memberId).maybeSingle()
        if (!m) throw new Error('upfront member not found')
        if (['exited','forfeit','active'].includes(m.status)) {
          // Stale upfront: do not insert/activate mid-cycle.
          await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
            groupId: tx.group_id, userId: tx.user_id, memo: 'Stale upfront, refund due',
            entries: chargeInEntries(amount, Number(meta.paymentFee ?? 0), 'unapplied_liability') })
          await flagFraud(supa, 'unapplied_payment', `Stale upfront ${tx.provider_reference} (member ${m.status}); refund due, spot not activated.`,
            { userId: tx.user_id, groupId: tx.group_id ?? undefined, sourceKey: `unapplied:${tx.provider_reference}` })
          await supa.from('transactions').update({ metadata: { ...meta, credited: true, excessAmount: amount } }).eq('id', tx.id)
          break
        }
        await supa.from('group_members').update({
          collateral_paid: true,
          collateral_balance: round2(Number(m.collateral_balance ?? 0) + Number(meta.collateralDue ?? 0)),
          prepaid_balance: round2(Number(m.prepaid_balance ?? 0) + Number(meta.firstContribution ?? 0)),
          status: m.status === 'pending_payment' ? 'active' : m.status,
        }).eq('id', meta.memberId)
        await supa.from('transactions').update({ metadata: { ...meta, credited: true } }).eq('id', tx.id)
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
      if (!meta.notified) {
        await notify(supa, tx.user_id, 'payment', '✅ Upfront Paid — Spot Active',
          `${ghs(amount)} confirmed (collateral ${ghs(Number(meta.collateralDue ?? 0))} + first contribution ${ghs(Number(meta.firstContribution ?? 0))}). Your spot is now active.`)
        await groupLog(supa, tx.group_id, tx.user_id, 'join', 'Member paid upfront (collateral + first contribution); spot active.')
        await supa.from('transactions').update({ metadata: { ...meta, credited: true, notified: true } }).eq('id', tx.id)
      }
      break
    }
    case 'debt_repayment': {
      if (!meta.debtId) throw new Error('debt repayment missing debtId')
      if (!meta.credited) {
        const { data: debt } = await supa.from('member_debts').select('*').eq('id', meta.debtId).maybeSingle()
        if (!debt) throw new Error('debt not found')
        const repaid = round2(Number(debt.repaid) + amount)
        const cleared = round2(Number(debt.principal) - Number(debt.seized_offset) - repaid) <= 0
        await supa.from('member_debts').update({
          repaid, status: cleared ? 'cleared' : 'open',
          cleared_at: cleared ? new Date().toISOString() : null,
        }).eq('id', debt.id)
        await supa.from('debt_repayments').insert({
          debt_id: debt.id, user_id: tx.user_id, transaction_id: tx.id,
          amount, status: 'success', idempotency_key: `repay:${tx.provider_reference}`,
        })
        if (debt.member_id) {
          const { data: m } = await supa.from('group_members').select('debt').eq('id', debt.member_id).maybeSingle()
          if (m) await supa.from('group_members')
            .update({ debt: Math.max(0, round2(Number(m.debt ?? 0) - amount)) }).eq('id', debt.member_id)
        }
        // Clear default flags when no open debt remains anywhere.
        const { data: open } = await supa.from('member_debts').select('id,principal,seized_offset,repaid')
          .eq('user_id', tx.user_id).eq('status', 'open')
        const stillOwed = (open ?? []).reduce((sum: number, d: any) => sum + debtOutstanding(d), 0)
        if (stillOwed <= 0) {
          await supa.from('group_members').update({ default_flag: false })
            .eq('user_id', tx.user_id).eq('default_flag', true)
        }
        await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
          groupId: tx.group_id, userId: tx.user_id, memo: 'Debt repayment confirmed',
          entries: chargeInEntries(amount, Number(meta.paymentFee ?? 0), 'member_pot_liability') }).catch(e => console.error('[ledger]', e))
        await supa.from('transactions').update({ metadata: { ...meta, credited: true } }).eq('id', tx.id)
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
      // Amount-vs-plan was verified before claiming.
      const { data: u } = await supa.from('users').select('premium_expires_at,is_premium').eq('id', tx.user_id).maybeSingle()
      const base = u?.is_premium && u.premium_expires_at && new Date(u.premium_expires_at) > new Date()
        ? new Date(u.premium_expires_at).getTime() : Date.now()
      const expires = new Date(base + (plan === 'yearly' ? 365 : 30) * 24 * 60 * 60 * 1000).toISOString()
      if (!meta.credited) {
        await supa.from('users').update({ is_premium: true, premium_plan: plan, premium_expires_at: expires }).eq('id', tx.user_id)
        await supa.from('group_members').update({ is_premium: true }).eq('user_id', tx.user_id)
        const { data: existingRev } = await supa.from('platform_revenue').select('id').eq('source_tx_id', tx.id).maybeSingle()
        if (!existingRev) {
          await supa.from('platform_revenue').insert({
            type: 'premium', amount, source_user_id: tx.user_id, source_tx_id: tx.id,
            metadata: { plan, expires },
          })
        }
        await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
          userId: tx.user_id, memo: 'Premium confirmed',
          entries: cashInEntries(amount, 'platform_revenue') }).catch(e => console.error('[ledger]', e))
        await supa.from('transactions').update({ metadata: { ...meta, credited: true } }).eq('id', tx.id)
      }
      if (!meta.notified) {
        await supa.from('notifications').insert({
          user_id: tx.user_id, type: 'system', title: '⭐ Premium Activated!',
          body: `Your ${plan} subscription is active. Enjoy early withdrawals, 0% payout fees, and AI advice!`,
        })
        await supa.from('transactions').update({ metadata: { ...meta, credited: true, notified: true } }).eq('id', tx.id)
      }
      break
    }
    case 'late_fee': {
      if (!meta.credited) {
        // 50% group pot (collector receives it), 50% platform.
        const { potShare, platformShare } = lateFeeSplit(amount)
        await recordLedger(supa, { sourceKey: `charge:${tx.provider_reference}`, transactionId: tx.id,
          groupId: tx.group_id, userId: tx.user_id, memo: 'Late fee confirmed (50% pot / 50% platform)',
          entries: [
            { account: 'paystack_cash', debit: round2(amount + Number(meta.paymentFee ?? 0)) },
            { account: 'member_pot_liability', credit: potShare },
            { account: 'platform_revenue', credit: platformShare },
            { account: 'payment_fee_passthrough', credit: Number(meta.paymentFee ?? 0) },
          ] }).catch(e => console.error('[ledger]', e))
        if (tx.round_id && potShare > 0) {
          const { data: r } = await supa.from('rounds').select('late_fee_pot_credit').eq('id', tx.round_id).maybeSingle()
          await supa.from('rounds').update({
            late_fee_pot_credit: round2(Number(r?.late_fee_pot_credit ?? 0) + potShare),
          }).eq('id', tx.round_id)
        }
        if (platformShare > 0) {
          const { data: existingRev } = await supa.from('platform_revenue').select('id').eq('source_tx_id', tx.id).maybeSingle()
          if (!existingRev) await supa.from('platform_revenue').insert({
            type: 'late_fee', amount: platformShare, source_user_id: tx.user_id,
            source_group_id: tx.group_id, source_tx_id: tx.id,
            metadata: { kind: 'late_fee_platform_share', grossAmount: amount, potShare },
          })
        }
        await supa.from('transactions').update({ metadata: { ...meta, credited: true, lateFeePotShare: potShare, lateFeePlatformShare: platformShare } }).eq('id', tx.id)
      }
      if (!meta.notified) {
        await supa.from('group_logs').insert({ group_id: tx.group_id, user_id: tx.user_id, type: 'late_fee', text: `Late fee GHS ${amount.toFixed(2)} paid.` })
        await supa.from('notifications').insert({ user_id: tx.user_id, type: 'payment', title: '✅ Late Fee Paid', body: `GHS ${amount.toFixed(2)} late fee recorded.` })
        await supa.from('transactions').update({ metadata: { ...meta, notified: true } }).eq('id', tx.id)
      }
      break
    }
    default:
      // payout/refund/withdrawal are transfers, never charges; ack only.
      console.error('[Paystack webhook] unexpected charge type', tx.type)
  }
}

async function onRefundProcessed(supa: any, eData: any): Promise<NextResponse> {
  const ref = eData.transaction_reference ?? eData.transaction?.reference ?? eData.reference
  if (!ref) return ok()
  const { data: tx } = await supa.from('transactions').select('*')
    .eq('provider_reference', ref).maybeSingle()
  if (!tx || tx.status === 'refunded') return ok()
  if (eData.currency && eData.currency !== 'GHS') return ok()
  const meta = tx.metadata as any ?? {}
  // Dedupe refund events; partial refunds reverse only their slice.
  const eventId = String(eData.id ?? eData.refund_reference ?? '')
  const seen: string[] = Array.isArray(meta.refundEventIds) ? meta.refundEventIds : []
  if (eventId && seen.includes(eventId)) return ok()
  const refundAmount = Number.isInteger(eData.amount)
    ? round2(eData.amount / 100) : round2(Number(tx.amount))
  const chargeTotal = Number(meta.chargeTotal ?? tx.amount)
  const { slice, cumulative, fullyRefunded } = refundSlice({
    txAmount: chargeTotal,
    alreadyRefunded: Number(tx.refunded_amount ?? 0),
    refundAmount,
  })
  if (slice <= 0) return ok()
  const { data: claimed } = await supa.from('transactions')
    .update({
      refunded_amount: cumulative,
      status: fullyRefunded ? 'refunded' : 'partially_refunded',
      metadata: { ...meta, refundEventIds: eventId ? [...seen, eventId] : seen },
    })
    .eq('id', tx.id).eq('refunded_amount', Number(tx.refunded_amount ?? 0))
    .in('status', ['success', 'pending', 'processing', 'partially_refunded'])
    .select('id').maybeSingle()
  if (!claimed) return retry() // concurrent refund event; redeliver

  // Obligation part of the refunded slice (rest is the payment fee).
  const baseSlice = chargeTotal > 0 ? round2(slice * Number(tx.amount) / chargeTotal) : slice
  const feeSlice = round2(slice - baseSlice)
  try {
    if (tx.type === 'contribution' && meta.credited && tx.contribution_id) {
      const appliedSlice = Math.min(baseSlice, Number(meta.appliedAmount ?? tx.amount))
      const { data: contrib } = await supa.from('round_contributions').select('*')
        .eq('id', tx.contribution_id).maybeSingle()
      if (contrib && appliedSlice > 0) {
        await supa.from('round_contributions').update({
          amount_paid: Math.max(0, round2(Number(contrib.amount_paid) - appliedSlice)),
          cash_paid: Math.max(0, round2(Number(contrib.cash_paid ?? 0) - appliedSlice)),
        }).eq('id', contrib.id)
        const { data: contribs } = await supa.from('round_contributions')
          .select('cash_paid').eq('round_id', tx.round_id)
        await supa.from('rounds').update({
          total_collected: round2((contribs ?? []).reduce((sum: number, c: any) => sum + Number(c.cash_paid ?? 0), 0)),
        }).eq('id', tx.round_id)
      }
      if (fullyRefunded) {
        const { data: u } = await supa.from('users')
          .select('total_contributed,total_payments,on_time_payments').eq('id', tx.user_id).maybeSingle()
        if (u) await supa.from('users').update({
          total_contributed: Math.max(0, round2(Number(u.total_contributed ?? 0) - Number(tx.amount))),
          total_payments: Math.max(0, (u.total_payments ?? 0) - 1),
          on_time_payments: Math.min(Math.max(0, (u.total_payments ?? 0) - 1), u.on_time_payments ?? 0),
        }).eq('id', tx.user_id)
        await supa.rpc('recalculate_trust_score', { p_user_id: tx.user_id })
      }
    } else if (tx.type === 'premium' && meta.credited && fullyRefunded) {
      await supa.from('users').update({ is_premium: false, premium_plan: null, premium_expires_at: null }).eq('id', tx.user_id)
      await supa.from('group_members').update({ is_premium: false }).eq('user_id', tx.user_id)
    } else if (tx.type === 'collateral' && meta.memberId && meta.credited) {
      const { data: m } = await supa.from('group_members')
        .select('collateral_balance').eq('id', meta.memberId).maybeSingle()
      if (m) {
        const balance = Math.max(0, round2(Number(m.collateral_balance ?? 0) - baseSlice))
        await supa.from('group_members').update({
          collateral_balance: balance, collateral_paid: balance > 0,
        }).eq('id', meta.memberId)
      }
    } else if (tx.type === 'upfront' && meta.memberId && meta.credited) {
      const ratio = Number(tx.amount) > 0 ? baseSlice / Number(tx.amount) : 0
      const { data: m } = await supa.from('group_members')
        .select('collateral_balance,prepaid_balance').eq('id', meta.memberId).maybeSingle()
      if (m) await supa.from('group_members').update({
        collateral_balance: Math.max(0, round2(Number(m.collateral_balance ?? 0) - Number(meta.collateralDue ?? 0) * ratio)),
        prepaid_balance: Math.max(0, round2(Number(m.prepaid_balance ?? 0) - Number(meta.firstContribution ?? 0) * ratio)),
        ...(fullyRefunded ? { collateral_paid: false, status: 'pending_payment' } : {}),
      }).eq('id', meta.memberId)
    } else if (tx.type === 'debt_repayment' && meta.debtId && meta.credited) {
      const { data: debt } = await supa.from('member_debts').select('*').eq('id', meta.debtId).maybeSingle()
      if (debt) {
        const repaid = Math.max(0, round2(Number(debt.repaid) - baseSlice))
        const outstanding = round2(Number(debt.principal) - Number(debt.seized_offset) - repaid)
        await supa.from('member_debts').update({
          repaid, status: outstanding > 0 ? 'open' : 'cleared',
          cleared_at: outstanding > 0 ? null : debt.cleared_at,
        }).eq('id', debt.id)
        if (debt.member_id) await supa.from('group_members')
          .update({ default_flag: outstanding > 0 }).eq('id', debt.member_id)
      }
    }
    if (tx.type === 'late_fee' && meta.credited) {
      const { potShare, platformShare } = lateFeeSplit(baseSlice)
      if (tx.round_id && potShare > 0) {
        const { data: r } = await supa.from('rounds').select('late_fee_pot_credit').eq('id', tx.round_id).maybeSingle()
        if (r) await supa.from('rounds').update({
          late_fee_pot_credit: Math.max(0, round2(Number(r.late_fee_pot_credit ?? 0) - potShare)),
        }).eq('id', tx.round_id)
      }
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
    await supa.from('transactions').update({
      metadata: { ...meta, refundEventIds: eventId ? [...seen, eventId] : seen,
        credited: fullyRefunded ? false : meta.credited, refunded: fullyRefunded },
    }).eq('id', tx.id)
    await supa.from('notifications').insert({
      user_id: tx.user_id, type: 'payment', title: '↩️ Payment Refunded',
      body: `GHS ${slice.toFixed(2)} of your GHS ${chargeTotal.toFixed(2)} ${tx.type} payment has been refunded${fullyRefunded ? ' and any credit reversed' : ' (partial refund; the rest stays applied)'}.`,
    })
  } catch (e) {
    console.error('[Paystack webhook refund reversal]', e)
    return retry()
  }
  return ok()
}
