import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth, toCamel } from '@/lib/api-helpers'

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const { data, error } = await auth.supabase.from('notifications').select('*')
    .eq('user_id', auth.userId).order('created_at',{ascending:false}).limit(60)
  if (error) return apiErr('Failed to fetch notifications', 500)
  return apiOk((data ?? []).map(toCamel))
}
 