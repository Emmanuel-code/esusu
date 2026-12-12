import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth, toCamel } from '@/lib/api-helpers'

export async function GET(req: NextRequest, { params }: { params: { ref: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  if (!params.ref || params.ref.length > 80) return apiErr('Reference required', 400)

  const { data: tx, error } = await auth.supabase.from('transactions')
    .select('status, amount, type, confirmed_at, failed_at')
    .eq('provider_reference', params.ref)
    .eq('user_id', auth.userId) // owner only
    .maybeSingle()
  if (error || !tx) return apiErr('Transaction not found', 404)
  return apiOk(toCamel(tx))
}
