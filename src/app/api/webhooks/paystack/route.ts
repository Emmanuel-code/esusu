import { NextRequest, NextResponse } from 'next/server'
import { createServiceSupabase } from '@/lib/supabase/service'
import { Paystack } from '@/lib/services'
import { PREMIUM_PRICES, round2 } from '@/lib/api-helpers'
import { notify, groupLog, debtOutstanding } from '@/lib/failsafe-server'
import { ghs } from '@/lib/failsafe'

const ok = () => new NextResponse('OK', { status: 200 })
const retry = () => new NextResponse('Retry', { status: 500 })
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function amountMatches(tx: any, eData: any): boolean {
  // Paystack amounts are in pesewas (minor units). Transfers may be
  // net of an early-withdrawal fee recorded in metadata.
  const expected = Number((tx.metadata as any)?.netAmount ?? tx.amount)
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
        // Notify only if THIS event transitioned the transaction.
        const { data: tx } = await supa.from('transactions')
          .update({ status: 'failed', failed_at: new Date().toISOString() })
          .eq('provider_reference', eData.reference)
          .in('status', ['pending', 'processing'])
          .select('user_id,amount,type').maybeSingle()
        if (tx) {
          const { data: fullTx } = await supa.from('transactions')
            .select('metadata,group_id').eq('provider_reference', eData.reference).maybeSingle()
          const meta = (fullTx?.metadata as any) ?? {}
          if (tx.type === 'refund' && meta.kind === 'collateral_refund' && meta.memberId) {
            const { data: m } = await supa.from('group_members')
              .select('collateral_balance,collateral_refunded_total').eq('id', meta.memberId).maybeSingle()
            if (m) await supa.from('group_members').update({
              collateral_balance: round2(Number(m.collateral_balance ?? 0) + Number(tx.amount)),
              collateral_refunded_total: Math.max(0, round2(Number(m.collateral_refunded_total ?? 0) - Number(tx.amount))),
              collateral_paid: true,
            }).eq('id', meta.memberId)
          }
          await supa.from('notifications').insert({
            user_id: tx.user_id, type: 'payment',
            title: '❌ Transfer Failed',
            body: `Your ${tx.type} of GHS ${Number(tx.amount).toFixed(2)} could not be processed. Please contact support.`,
          })
        }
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
      if (meta.memberId) await supa.from('group_members').update({ has_collected: true }).eq('id', meta.memberId)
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
    } else if (tx.type === 'refund' && !meta.notified) {
      await supa.from('notifications').insert({
        user_id: tx.user_id, type: 'payment', title: '✅ Refund Sent',
        body: `GHS ${Number(tx.amount).toFixed(2)} has been refunded to your mobile money account.`,
      })
      await supa.from('transactions').update({ metadata: { ...meta, notified: true } }).eq('id', tx.id)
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
        // Increment, capped at amount due (never overwrite).
        const newPaid = Math.min(Number(contrib.amount_due), round2(Number(contrib.amount_paid) + amount))
        const { error } = await supa.from('round_contributions')
          .update({
            amount_paid: newPaid, paid_at: new Date().toISOString(),
            // Paid in full: any outstanding late fee is cleared.
            ...(newPaid >= Number(contrib.amount_due) ? { late_fee_applied: 0 } : {}),
          }).eq('id', contrib.id)
        if (error) throw error
        await supa.from('transactions').update({ metadata: { ...meta, credited: true } }).eq('id', tx.id)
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
      const { data: member } = await supa.from('group_members').select('id')
        .eq('id', meta.memberId).eq('group_id', tx.group_id).eq('user_id', tx.user_id).maybeSingle()
      if (!member) throw new Error('collateral member mismatch')
      if (!meta.credited) {
        const { data: m } = await supa.from('group_members')
          .select('collateral_balance').eq('id', meta.memberId).maybeSingle()
        await supa.from('group_members').update({
          collateral_paid: true,
          collateral_balance: round2(Number(m?.collateral_balance ?? 0) + amount),
        }).eq('id', meta.memberId)
        await supa.from('transactions').update({ metadata: { ...meta, credited: true } }).eq('id', tx.id)
      }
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
        await supa.from('group_members').update({
          collateral_paid: true,
          collateral_balance: round2(Number(m.collateral_balance ?? 0) + Number(meta.collateralDue ?? 0)),
          prepaid_balance: round2(Number(m.prepaid_balance ?? 0) + Number(meta.firstContribution ?? 0)),
          status: m.status === 'pending_payment' ? 'active' : m.status,
        }).eq('id', meta.memberId)
        await supa.from('transactions').update({ metadata: { ...meta, credited: true } }).eq('id', tx.id)
      }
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

  const { data: claimed } = await supa.from('transactions')
    .update({ status: 'refunded' }).eq('id', tx.id).in('status', ['success', 'pending', 'processing'])
    .select('id').maybeSingle()
  if (!claimed) return ok()

  const meta = tx.metadata as any ?? {}
  const amount = round2(Number(tx.amount))
  try {
    if (tx.type === 'contribution' && meta.credited && tx.contribution_id) {
      const { data: contrib } = await supa.from('round_contributions').select('*')
        .eq('id', tx.contribution_id).maybeSingle()
      if (contrib) {
        await supa.from('round_contributions').update({
          amount_paid: Math.max(0, round2(Number(contrib.amount_paid) - amount)),
        }).eq('id', contrib.id)
        const { data: contribs } = await supa.from('round_contributions').select('amount_paid').eq('round_id', tx.round_id)
        const total = round2((contribs ?? []).reduce((sum: number, c: any) => sum + Number(c.amount_paid), 0))
        await supa.from('rounds').update({ total_collected: total }).eq('id', tx.round_id)
      }
      const { data: u } = await supa.from('users')
        .select('total_contributed,total_payments,on_time_payments').eq('id', tx.user_id).maybeSingle()
      if (u) {
        await supa.from('users').update({
          total_contributed: Math.max(0, round2(Number(u.total_contributed ?? 0) - amount)),
          total_payments: Math.max(0, (u.total_payments ?? 0) - 1),
          on_time_payments: Math.min(Math.max(0, (u.total_payments ?? 0) - 1), u.on_time_payments ?? 0),
        }).eq('id', tx.user_id)
      }
      await supa.rpc('recalculate_trust_score', { p_user_id: tx.user_id })
    } else if (tx.type === 'premium' && meta.credited) {
      await supa.from('users').update({ is_premium: false, premium_plan: null, premium_expires_at: null }).eq('id', tx.user_id)
      await supa.from('group_members').update({ is_premium: false }).eq('user_id', tx.user_id)
    } else if (tx.type === 'collateral' && meta.memberId) {
      await supa.from('group_members').update({ collateral_paid: false }).eq('id', meta.memberId)
    }
    await supa.from('transactions').update({ metadata: { ...meta, credited: false, refunded: true } }).eq('id', tx.id)
    await supa.from('notifications').insert({
      user_id: tx.user_id, type: 'payment', title: '↩️ Payment Refunded',
      body: `Your GHS ${amount.toFixed(2)} ${tx.type} payment has been refunded and any credit reversed.`,
    })
  } catch (e) {
    console.error('[Paystack webhook refund reversal]', e)
    return retry()
  }
  return ok()
}
