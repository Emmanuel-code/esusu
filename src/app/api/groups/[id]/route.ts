import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'
import { GROUP_SELECT, presentGroup } from '@/lib/groups'

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  const { data: membership } = await auth.supabase.from('group_members').select('id')
    .eq('group_id', params.id).eq('user_id', auth.userId)
    .eq('status', 'active').eq('waitlist', false).maybeSingle()
  if (!membership) return apiErr('Not an active member of this group', 403)

  const { data, error } = await auth.supabase
    .from('groups').select(GROUP_SELECT).eq('id', params.id).maybeSingle()
  if (error || !data) return apiErr('Group not found', 404)
  return apiOk(presentGroup(data, auth.userId))
}
