import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'
import { recordRulesAcceptance, requiredRulesVersion } from '@/lib/failsafe-server'

const schema = z.object({ acceptedRulesVersion: z.number().int().positive() })

// Record re-acceptance after a rules change (who/group/version/when).
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr('acceptedRulesVersion required', 400)

  const { data: group } = await supa.from('groups').select('*').eq('id', params.id).maybeSingle()
  if (!group) return apiErr('Group not found', 404)
  const required = requiredRulesVersion(group)
  if (p.data.acceptedRulesVersion !== required)
    return apiErr(`Rules version ${required} must be accepted (got ${p.data.acceptedRulesVersion})`, 400)

  const { data: member } = await supa.from('group_members').select('id')
    .eq('group_id', params.id).eq('user_id', auth.userId).maybeSingle()
  if (!member) return apiErr('You are not a member of this group', 403)

  const snap = await recordRulesAcceptance(supa, auth.userId, group)
  return apiOk({ accepted: true, rulesVersion: snap.rulesVersion })
}
