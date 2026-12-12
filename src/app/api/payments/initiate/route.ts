import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, genRef } from '@/lib/api-helpers'
import { Paystack } from '@/lib/services'

const schema = z.object({
  amount: z.number().positive(),
  type: z.enum(['contribution', 'withdrawal', 'collateral', 'late_fee', 'refund', 'payout', 'premium']),
  groupId: z.string().optional(),
  roundId: z.string().optional(),
  contributionId: z.string().optional(),
  memberId: z.string().optional(),
  paymentMethodId: z.string().optional(),
  note: z.string().max(200).optional(),
  metadata: z.record(z.unknown()).optional(),
})

const MOMO_CODES: Record<string, string> = {
  'MTN MoMo': 'mtn', 'Vodafone Cash': 'vodafone', 'AirtelTigo Money': 'tigo', 'Orange Money': 'orange', 'Wave': 'wave',
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { amount, type, groupId, roundId, contributionId, memberId, paymentMethodId, note, metadata } = p.data

  let pm: any = null
  if (paymentMethodId && paymentMethodId !== '__new__') {
    const { data } = await auth.supabase.from('payment_methods')
      .select('*').eq('id', paymentMethodId).eq('user_id', auth.userId).single()
    if (!data) return apiErr('Payment method not found', 404)
    pm = data
  }

  const newMethod = (metadata as any)?.newMethod as { type: string; provider: string; number: string } | undefined
  const reference = genRef('PAY')

  const { data: tx, error: txErr } = await auth.supabase.from('transactions').insert({
    user_id: auth.userId, group_id: groupId ?? null, round_id: roundId ?? null,
    contribution_id: contributionId ?? null, type, status: 'pending',
    amount, currency: 'GHS',
    provider: pm ? pm.provider : newMethod?.provider ?? 'paystack',
    provider_reference: reference, description: note ?? `Susu ${type}`, note,
    metadata: { paymentMethodId: paymentMethodId ?? null, memberId: memberId ?? null, newMethod: newMethod ?? null, ...(metadata ?? {}) },
  }).select().single()

  if (txErr || !tx) return apiErr('Failed to create transaction', 500)

  try {
    const momoPhone = pm?.type === 'momo' ? pm.number : newMethod?.type === 'momo' ? newMethod.number : undefined
    const momoProvider = pm?.type === 'momo' ? MOMO_CODES[pm.provider] ?? 'mtn' : newMethod?.type === 'momo' ? MOMO_CODES[newMethod.provider ?? ''] ?? 'mtn' : undefined
    const channels = pm?.type === 'bank' ? ['bank_transfer'] : ['mobile_money']

    const result = await Paystack.initializeTransaction({
      email: `${auth.userId}@susu.app`, amount, currency: 'GHS', reference,
      callbackUrl: `${process.env.NEXT_PUBLIC_APP_URL}/api/payments/callback?ref=${reference}`,
      channels, metadata: { transactionId: tx.id, userId: auth.userId, groupId, roundId, contributionId, type, ...(metadata ?? {}) },
      mobileMoneyPhone: momoPhone, mobileMoneyProvider: momoProvider,
    })

    return apiOk({ transactionId: tx.id, reference, authorizationUrl: result.authorization_url, accessCode: result.access_code })
  } catch (e) {
    await auth.supabase.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() }).eq('id', tx.id)
    console.error('[payments/initiate]', e)
    return apiErr('Payment initiation failed. Please try again.', 503)
  }
}
