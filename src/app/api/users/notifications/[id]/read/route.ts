import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  await auth.supabase.from('notifications').update({read:true}).eq('id', params.id).eq('user_id', auth.userId)
  return apiOk({ updated:true })
}
 