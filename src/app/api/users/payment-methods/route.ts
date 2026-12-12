import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, toCamel } from '@/lib/api-helpers'
import { Paystack } from '@/lib/services'

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const { data, error } = await auth.supabase.from('payment_methods').select('*')
    .eq('user_id', auth.userId).order('is_default',{ascending:false}).order('created_at',{ascending:true})
  if (error) return apiErr('Failed to fetch payment methods', 500)
  return apiOk((data ?? []).map(toCamel))
}
 
const addSchema = z.object({
  type:      z.enum(['momo','bank']),
  provider:  z.string().min(2),
  number:    z.string().min(6),
  label:     z.string().min(2),
  isDefault: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const p = addSchema.safeParse(await req.json().catch(()=>null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { type, provider, number, label, isDefault } = p.data
  const { count } = await auth.supabase.from('payment_methods').select('id',{count:'exact'}).eq('user_id', auth.userId)
  const willBeDefault = isDefault || (count ?? 0) === 0
  if (willBeDefault) await auth.supabase.from('payment_methods').update({is_default:false}).eq('user_id', auth.userId)
  const { data:pm, error } = await auth.supabase.from('payment_methods')
    .insert({ user_id:auth.userId, type, provider, number, label, is_default:willBeDefault }).select().single()
  if (error || !pm) return apiErr('Failed to add payment method', 500)
  // Register Paystack transfer recipient async (non-blocking)
  if (type === 'momo') {
    const CODES: Record<string,string> = { 'MTN MoMo':'MTN', 'Vodafone Cash':'VOD', 'AirtelTigo Money':'ATL' }
    auth.supabase.from('users').select('name').eq('id', auth.userId).single().then(async ({data:u}) => {
      try {
        const r = await Paystack.createTransferRecipient({
          type:'mobile_money', name:(u as any)?.name ?? 'Susu Member',
          accountNumber:number.replace(/\D/g,''), bankCode:CODES[provider]??'MTN', currency:'GHS',
        })
        await auth.supabase.from('payment_methods').update({paystack_authorization_code:r.recipient_code}).eq('id', pm.id)
      } catch {}
    })
  }
  return apiOk(toCamel(pm), 201)
}
