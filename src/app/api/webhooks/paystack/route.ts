import { NextRequest, NextResponse } from 'next/server'
import { createServiceSupabase } from '@/lib/supabase/service'
import { Paystack } from '@/lib/services'
import { PREMIUM_PRICES, round2 } from '@/lib/api-helpers'

const ok = () => new NextResponse('OK', { status: 200 })
const retry = () => new NextResponse('Retry', { status: 500 })
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function amountMatches(tx: any, eData: any): boolean {
  // Paystack amounts are in pesewas (minor units).
  return eData.currency === 'GHS' &&
    Number.isInteger(eData.amount) &&
    eData.amount === Math.round(Number(tx.amount) * 100)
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
      await supa.from('group_members').update({ collateral_paid: true }).eq('id', meta.memberId)
      await supa.rpc('maybe_start_group', { p_group_id: tx.group_id })
      if (!meta.notified) {
        await supa.from('notifications').insert({ user_id: tx.user_id, type: 'payment', title: '✅ Collateral Paid', body: `Your GHS ${amount.toFixed(2)} collateral has been confirmed.` })
        await supa.from('transactions').update({ metadata: { ...meta, notified: true } }).eq('id', tx.id)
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
