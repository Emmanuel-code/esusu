import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, genRef } from '@/lib/api-helpers'
import { Paystack } from '@/lib/services'

const schema = z.object({
  groupId: z.string(),
  roundId: z.string(),
  memberId: z.string(),
  amount: z.number().positive(),
  note: z.string().max(200).optional(),
  paymentMethodId: z.string(),
})

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  const { data: user } = await auth.supabase.from('users')
    .select('is_premium,premium_expires_at,name').eq('id', auth.userId).single()
  if (!user?.is_premium) return apiErr('Premium subscription required for early withdrawals', 403)
  if (user.premium_expires_at && new Date(user.premium_expires_at) < new Date())
    return apiErr('Your Premium subscription has expired', 403)

  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { groupId, roundId, memberId, amount, note, paymentMethodId } = p.data

  const { data: round } = await auth.supabase.from('rounds')
    .select('*, group_members!collector_id(id, user_id)').eq('id', roundId).eq('group_id', groupId).single()
  if (!round) return apiErr('Round not found', 404)
  if ((round.group_members as any)?.user_id !== auth.userId)
    return apiErr('You are not the collector for this round', 403)

  // Calculate available funds
  const { data: contribs } = await auth.supabase.from('round_contributions')
    .select('amount_paid,is_exempt').eq('round_id', roundId)
  const paidByOthers = (contribs ?? []).filter((c: any) => !c.is_exempt)
    .reduce((s: number, c: any) => s + Number(c.amount_paid), 0)
  const { data: prevWdr } = await auth.supabase.from('early_withdrawals')
    .select('amount').eq('round_id', roundId).eq('member_id', memberId)
  const alreadyDrawn = (prevWdr ?? []).reduce((s: number, w: any) => s + Number(w.amount), 0)
  const available = paidByOthers - alreadyDrawn

  if (amount > available) return apiErr(`Only GHS ${available.toFixed(2)} available right now`, 400)

  const { data: pm } = await auth.supabase.from('payment_methods')
    .select('*').eq('id', paymentMethodId).eq('user_id', auth.userId).single()
  if (!pm) return apiErr('Payment method not found', 404)

  const reference = genRef('WDR')
  const { data: tx, error } = await auth.supabase.from('transactions').insert({
    user_id: auth.userId, group_id: groupId, round_id: roundId,
    type: 'withdrawal', status: 'pending', amount, currency: 'GHS',
    provider: pm.provider, provider_reference: reference,
    description: `Early withdrawal — Round ${round.round_number}`, note,
    metadata: { memberId, roundNumber: round.round_number },
  }).select().single()

  if (error || !tx) return apiErr('Failed to create withdrawal record', 500)

  try {
    // Get or create Paystack recipient
    let recipientCode = pm.paystack_authorization_code
    if (!recipientCode) {
      const CODES: Record<string, string> = { 'MTN MoMo': 'MTN', 'Vodafone Cash': 'VOD', 'AirtelTigo Money': 'ATL' }
      const r = await Paystack.createTransferRecipient({
        type: 'mobile_money', name: (user as any).name ?? 'Susu Member',
        accountNumber: (pm.number as string).replace(/\D/g, ''),
        bankCode: CODES[pm.provider as string] ?? 'MTN', currency: 'GHS',
      })
      recipientCode = r.recipient_code
      await auth.supabase.from('payment_methods')
        .update({ paystack_authorization_code: recipientCode }).eq('id', pm.id)
    }

    await Paystack.initiateTransfer({
      amount, recipient: recipientCode,
      reason: note ?? `Susu early withdrawal Round ${round.round_number}`, reference,
    })

    return apiOk({ transactionId: tx.id, reference, amount, available: available - amount })
  } catch (e) {
    await auth.supabase.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() }).eq('id', tx.id)
    console.error('[payments/withdraw]', e)
    return apiErr('Withdrawal failed. Please try again.', 503)
  }
}
