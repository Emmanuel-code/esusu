import { NextRequest } from 'next/server'
import { audit } from '@/lib/failsafe-server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'
import { nextFreePosition } from '@/lib/groups'

const schema = z.object({ memberId: z.string().uuid() })

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase
  const { data: group } = await supa.from('groups').select('*').eq('id', params.id).maybeSingle()
  if (!group) return apiErr('Group not found', 404)
  if (group.created_by !== auth.userId) return apiErr('Only group admin can promote members', 403)
  if (group.cycle_status !== 'filling')
    return apiErr('Waitlist members can only be promoted while the group is filling', 400)

  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr('memberId required', 400)

  const { data: member } = await supa.from('group_members')
    .select('*, users(name)').eq('id', p.data.memberId).eq('group_id', params.id).maybeSingle()
  if (!member) return apiErr('Member not found in this group', 404)
  if (!member.waitlist || member.status !== 'waitlist') return apiErr('Member is not on the waitlist', 400)

  const position = await nextFreePosition(supa, params.id, group.max_members)
  if (position === null) return apiErr('Group is full', 400)

  const { error } = await supa.from('group_members')
    .update({ status: group.pay_before_join ? 'pending_payment' : 'active', waitlist: false, position, collateral_paid: Number(member.collateral_balance ?? 0) >= Number(member.collateral_due ?? group.collateral ?? 0) && (Number(member.collateral_due ?? group.collateral ?? 0) === 0 || member.collateral_paid) })
    .eq('id', member.id).eq('group_id', params.id)
  if (error) return apiErr('Failed to promote member', 500)

  await supa.from('group_logs').insert({
    group_id: params.id, user_id: auth.userId, type: 'waitlist',
    text: `${(member.users as any)?.name ?? 'Member'} promoted from waitlist to active rotation.`,
  })
  await audit(supa, auth.userId, 'promote_waitlist', {
    targetType: 'group_member', targetId: member.id, groupId: params.id, detail: { position },
  })
  await supa.rpc('maybe_start_group', { p_group_id: params.id })
  return apiOk({ promoted: true })
}
