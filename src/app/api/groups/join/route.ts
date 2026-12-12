import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, toCamel } from '@/lib/api-helpers'

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (!auth.ok) return auth.response
  const { inviteCode } = z.object({ inviteCode:z.string().min(4) }).parse(await req.json().catch(()=>({})))
  const { data:group } = await auth.supabase.from('groups').select('*').eq('invite_code', inviteCode.toUpperCase()).maybeSingle()
  if (!group) return apiErr('Invalid invite code', 404)
  if (group.cycle_status === 'active')   return apiErr('This group cycle has already started', 400)
  if (group.cycle_status === 'complete') return apiErr('This group has completed its cycle', 400)
  const { count:existing } = await auth.supabase.from('group_members').select('id', { count:'exact' }).eq('group_id', group.id).eq('user_id', auth.userId)
  if ((existing ?? 0) > 0) return apiErr('You are already in this group', 400)
  const { count:activeCount } = await auth.supabase.from('group_members').select('id', { count:'exact' }).eq('group_id', group.id).eq('status','active').neq('waitlist',true)
  if ((activeCount ?? 0) >= group.max_members) return apiErr('Group is full', 400)
  const { data:member, error } = await auth.supabase.from('group_members').insert({
    group_id:group.id, user_id:auth.userId, position:(activeCount ?? 0)+1, status:'active', collateral_paid:false,
  }).select().single()
  if (error || !member) return apiErr('Failed to join group', 500)
  await auth.supabase.from('group_logs').insert({
    group_id:group.id, user_id:auth.userId, type:'join',
    text:`New member joined via invite code. Collateral GHS ${group.collateral} required.`,
  })
  await auth.supabase.rpc('maybe_start_group', { p_group_id:group.id }).catch(console.error)
  return apiOk({ joined:true, group:toCamel(group) })
}
