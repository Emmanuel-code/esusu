import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const { data:pm } = await auth.supabase.from('payment_methods').select('is_default').eq('id', params.id).eq('user_id', auth.userId).single()
  if (!pm) return apiErr('Payment method not found', 404)
  await auth.supabase.from('payment_methods').delete().eq('id', params.id).eq('user_id', auth.userId)
  if (pm.is_default) {
    const { data:next } = await auth.supabase.from('payment_methods').select('id').eq('user_id', auth.userId).order('created_at',{ascending:true}).limit(1).maybeSingle()
    if (next) await auth.supabase.from('payment_methods').update({is_default:true}).eq('id', next.id)
  }
  return apiOk({ deleted:true })
}
 