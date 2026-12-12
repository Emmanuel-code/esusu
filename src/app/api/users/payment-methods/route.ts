import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, toCamel } from '@/lib/api-helpers'
import { ensureTransferRecipient } from '@/lib/services'
import { normalizeAnyPhone } from '@/lib/phone'
import { flagFraud } from '@/lib/failsafe-server'

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const { data, error } = await auth.supabase.from('payment_methods').select('*')
    .eq('user_id', auth.userId).order('is_default', { ascending: false }).order('created_at', { ascending: true })
  if (error) return apiErr('Failed to fetch payment methods', 500)
  return apiOk((data ?? []).map(toCamel))
}

const addSchema = z.object({
  type: z.enum(['momo', 'bank']),
  provider: z.string().trim().min(2).max(40),
  number: z.string().trim().min(6).max(24),
  label: z.string().trim().min(2).max(60),
  isDefault: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const p = addSchema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { type, provider, label, isDefault } = p.data

  let number: string
  if (type === 'momo') {
    const normalized = normalizeAnyPhone(p.data.number)
    if (!normalized) return apiErr('Invalid mobile money number', 400)
    number = normalized
  } else {
    number = p.data.number.replace(/[^\d]/g, '')
    if (number.length < 6 || number.length > 20) return apiErr('Invalid bank account number', 400)
  }

  const { data: dupe } = await auth.supabase.from('payment_methods').select('id')
    .eq('user_id', auth.userId).eq('type', type).eq('number', number).maybeSingle()
  if (dupe) return apiErr('This payment method is already saved', 400)

  const { count } = await auth.supabase.from('payment_methods')
    .select('id', { count: 'exact', head: true }).eq('user_id', auth.userId)
  const willBeDefault = isDefault || (count ?? 0) === 0
  if (willBeDefault) {
    await auth.supabase.from('payment_methods').update({ is_default: false }).eq('user_id', auth.userId)
  }
  const { data: pm, error } = await auth.supabase.from('payment_methods')
    .insert({ user_id: auth.userId, type, provider, number, label, is_default: willBeDefault })
    .select().single()
  if (error || !pm) return apiErr('Failed to add payment method', 500)

  if (type === 'momo') {
    const { data: others } = await auth.supabase.from('payment_methods').select('user_id')
      .eq('type', 'momo').eq('number', number).neq('user_id', auth.userId).limit(1)
    if (others?.length) {
      await flagFraud(auth.supabase, 'shared_momo',
        'Same MoMo number saved on multiple accounts.',
        { userId: auth.userId, sourceKey: `shared-momo:${auth.userId}` })
    }
  }
  // Pre-register the Paystack transfer recipient (best effort; the
  // withdraw/payout paths retry this if it fails here).
  if (type === 'momo') {
    const { data: u } = await auth.supabase.from('users').select('name').eq('id', auth.userId).maybeSingle()
    ensureTransferRecipient(auth.supabase, pm, u?.name ?? 'Susu Member').catch(() => null)
  }
  return apiOk(toCamel(pm), 201)
}
