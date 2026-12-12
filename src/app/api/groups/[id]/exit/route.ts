import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  const { memberId, reason } = await req.json().catch(()=>({}))
  if (!memberId) return apiErr('memberId required', 400)

  const { data:member } = await auth.supabase
    .from('group_members').select('*, groups(*)').eq('id', memberId).eq('group_id', params.id).single()
  if (!member) return apiErr('Member not found', 404)
 
  const g       = member.groups as any
  const isAdmin = g.created_by === auth.userId
  const isSelf  = member.user_id === auth.userId
  if (!isAdmin && !isSelf) return apiErr('Not authorized', 403)

  const { count:activeCount } = await auth.supabase.from('group_members')
    .select('id', { count:'exact' }).eq('group_id', params.id).eq('status','active')
  const roundsLeft = Math.max(0, (activeCount ?? 0) - g.current_round)
  const debt       = member.has_collected ? roundsLeft * g.amount : 0

  await auth.supabase.from('group_members').update({
    status:      member.has_collected ? 'forfeit' : 'exited',
    debt,
    exited_at:   new Date().toISOString(),
    exit_reason: reason ?? null,
  }).eq('id', memberId)

  await auth.supabase.rpc('recalculate_trust_score', { p_user_id:member.user_id })

  await auth.supabase.from('group_logs').insert({
    group_id:params.id, user_id:auth.userId, type:'forfeit',
    text: member.has_collected
      ? `Member forfeited after collecting. Debt GHS ${debt} recorded.${reason?` Reason: ${reason}`:''}`
      : `Member exited before collecting.${reason?` Reason: ${reason}`:''}`,
  })

  // Auto-promote first waitlister if a forfeit created a vacancy
  if (member.has_collected) {
    const { data:waiter } = await auth.supabase.from('group_members')
      .select('*, users(name)').eq('group_id', params.id).eq('waitlist', true)
      .eq('status','waitlist').order('joined_at',{ascending:true}).limit(1).maybeSingle()
    if (waiter) {
      await auth.supabase.from('group_members')
        .update({ status:'active', position:member.position, waitlist:false }).eq('id', waiter.id)
      await auth.supabase.from('group_logs').insert({
        group_id:params.id, user_id:null, type:'waitlist',
        text:`${(waiter.users as any)?.name ?? 'Waitlist member'} promoted to position #${member.position}.`,
      })
    }
  }

  return apiOk({ exited:true, debt })
}
