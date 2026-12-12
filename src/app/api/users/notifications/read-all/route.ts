import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'

export async function PATCH(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  await auth.supabase.from('notifications').update({read:true}).eq('user_id', auth.userId).eq('read', false)
  return apiOk({ updated:true })
}
  