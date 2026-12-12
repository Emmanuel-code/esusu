import { NextRequest, NextResponse } from 'next/server'
import { createServiceSupabase } from '@/lib/supabase/service'
import { Paystack } from '@/lib/services'

export async function POST(req: NextRequest) {
  const sig = req.headers.get('x-paystack-signature') ?? ''
  const raw = await req.text()
  if (!Paystack.verifyWebhookSignature(raw, sig)) {
    console.error('[Paystack webhook] Invalid signature')
    return new NextResponse('Unauthorized', { status: 401 })
  }
  const event = JSON.parse(raw)
  const supa = createServiceSupabase()
  const eData = event.data ?? {}
  console.log('[Paystack webhook]', event.event, eData.reference)
  try { 
    switch (event.event) {
      case 'charge.success': {
        const ref = eData.reference
        if (!ref) break
        
        // Atomic update to prevent race conditions
        const { data: tx } = await supa.from('transactions')
          .update({ status: 'success', confirmed_at: new Date().toISOString(), provider_tx_id: String(eData.id ?? '') })
          .eq('provider_reference', ref)
          .eq('status', 'pending')
          .select()
          .maybeSingle()
          
        if (!tx) break // Not found or already processed (idempotency)
        
        // Handle by type
        await handleSuccess(supa, tx, eData)
        break
      }
      case 'transfer.success': {
        const ref = eData.reference
        if (!ref) break

        const { data: tx } = await supa.from('transactions')
          .update({ status: 'success', confirmed_at: new Date().toISOString() })
          .eq('provider_reference', ref)
          .eq('status', 'pending')
          .select()
          .maybeSingle()

        if (!tx) break
        
        // Record early_withdrawal entry
        if (tx.type === 'withdrawal' && tx.round_id) {
          const meta = tx.metadata as any
          await supa.from('early_withdrawals').upsert({
            round_id: tx.round_id, member_id: meta.memberId ?? null,
            transaction_id: tx.id, amount: tx.amount, note: tx.note ?? null,
          }, { onConflict: 'transaction_id' })
          await supa.from('group_logs').insert({
            group_id: tx.group_id, user_id: tx.user_id, type: 'withdrawal',
            text: `Early withdrawal of GHS ${tx.amount} confirmed.${tx.note ? ` Note: ${tx.note}` : ''}`,
          })
          await supa.from('notifications').insert({
            user_id: tx.user_id, type: 'payout',
            title: '✅ Withdrawal Sent',
            body: `GHS ${tx.amount} has been sent to your mobile money account.`,
          })
        }
        break
      }
      case 'transfer.failed':
      case 'transfer.reversed': {
        const ref = eData.reference
        if (!ref) break
        await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() }).eq('provider_reference', ref).eq('status', 'pending')
        const { data: tx } = await supa.from('transactions').select('user_id,amount,type').eq('provider_reference', ref).maybeSingle()
        if (tx) {
          await supa.from('notifications').insert({
            user_id: tx.user_id, type: 'payment',
            title: '❌ Transfer Failed',
            body: `Your withdrawal of GHS ${tx.amount} could not be processed. Please contact support.`,
          })
        }
        break
      }
      case 'subscription.disable': {
        const email = eData.customer?.email ?? ''
        const uid = email.split('@')[0]
        if (uid) {
          await supa.from('users').update({ is_premium: false, premium_plan: null }).eq('id', uid)
          await supa.from('notifications').insert({
            user_id: uid, type: 'system', title: 'Premium Cancelled',
            body: 'Your Susu Premium subscription has been cancelled.',
          })
        }
        break
      }
    }
  } catch (e) {
    console.error('[Paystack webhook error]', e)
  }
  return new NextResponse('OK', { status: 200 })
}

async function handleSuccess(supa: any, tx: any, paystackData: any) {
  const meta = tx.metadata as any ?? {}
  switch (tx.type) {
    case 'contribution': {
      const contributionId = meta.contributionId ?? null
      if (contributionId) {
        await supa.from('round_contributions').update({ amount_paid: tx.amount, paid_at: new Date().toISOString() }).eq('id', contributionId)
      } else if (tx.round_id && meta.memberId) {
        // Upsert contribution row
        const { data: existing } = await supa.from('round_contributions').select('id,amount_paid').eq('round_id', tx.round_id).eq('member_id', meta.memberId).maybeSingle()
        if (existing) {
          const newPaid = Number(existing.amount_paid) + Number(tx.amount)
          await supa.from('round_contributions').update({ amount_paid: newPaid, paid_at: new Date().toISOString() }).eq('id', existing.id)
        }
      }
      // Update round total_collected
      if (tx.round_id) {
        const { data: contribs } = await supa.from('round_contributions').select('amount_paid').eq('round_id', tx.round_id)
        const total = (contribs ?? []).reduce((s: number, c: any) => s + Number(c.amount_paid), 0)
        await supa.from('rounds').update({ total_collected: total }).eq('id', tx.round_id)
      }
      await supa.rpc('recalculate_trust_score', { p_user_id: tx.user_id })
      await supa.from('group_logs').insert({ group_id: tx.group_id, user_id: tx.user_id, type: 'contribution', text: `GHS ${tx.amount} contribution confirmed.` })
      await supa.from('notifications').insert({ user_id: tx.user_id, type: 'payment', title: '✅ Payment Confirmed', body: `GHS ${tx.amount} contribution recorded.` })
      break
    }
    case 'collateral': {
      if (meta.memberId) await supa.from('group_members').update({ collateral_paid: true }).eq('id', meta.memberId)
      await supa.rpc('maybe_start_group', { p_group_id: tx.group_id })
      await supa.from('notifications').insert({ user_id: tx.user_id, type: 'payment', title: '✅ Collateral Paid', body: `Your GHS ${tx.amount} collateral has been confirmed.` })
      break
    }
    case 'premium': {
      const plan = meta.plan ?? 'monthly'
      const days = plan === 'yearly' ? 365 : 30
      const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
      await supa.from('users').update({ is_premium: true, premium_plan: plan, premium_expires_at: expires }).eq('id', tx.user_id)
      if (meta.memberId) await supa.from('group_members').update({ is_premium: true }).eq('id', meta.memberId)
      
      // Record revenue
      await supa.from('platform_revenue').insert({
        type: 'premium',
        amount: tx.amount,
        source_user_id: tx.user_id,
        source_tx_id: tx.id,
        metadata: { plan, expires }
      })

      await supa.from('notifications').insert({
        user_id: tx.user_id, type: 'system', title: '⭐ Premium Activated!',
        body: `Your ${plan} subscription is active. Enjoy early withdrawals, 0% payout fees, and AI advice!`,
      })
      break
    }
    case 'payout': {
      if (meta.memberId) await supa.from('group_members').update({ has_collected: true }).eq('id', meta.memberId)
      await supa.from('group_logs').insert({ group_id: tx.group_id, user_id: tx.user_id, type: 'payout', text: `GHS ${tx.amount} payout confirmed.` })
      break
    }
    case 'late_fee': {
      await supa.from('group_logs').insert({ group_id: tx.group_id, user_id: tx.user_id, type: 'late_fee', text: `Late fee GHS ${tx.amount} paid.` })
      break
    }
  }
}
