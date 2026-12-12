import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  const { data:group } = await auth.supabase.from('groups').select('*').eq('id', params.id).single()
  if (!group || group.created_by !== auth.userId) return apiErr('Only group admin can mark payments', 403)

  const { memberId, contributionId, amount } = await req.json().catch(()=>({}))
  if (!memberId) return apiErr('memberId required', 400)
 
  const { data:member } = await auth.supabase
    .from('group_members').select('*, users(name)').eq('id', memberId).single()
  if (!member) return apiErr('Member not found', 404)

  if (contributionId) {
    await auth.supabase.from('round_contributions')
      .update({ amount_paid:amount ?? group.amount, paid_at:new Date().toISOString() }).eq('id', contributionId)
  }

  await auth.supabase.from('group_logs').insert({
    group_id:params.id, user_id:auth.userId, type:'info',
    text:`Admin marked ${(member.users as any)?.name ?? 'member'} as paid for Round ${group.current_round}.`,
  })

  await auth.supabase.rpc('recalculate_trust_score', { p_user_id:member.user_id })
  return apiOk({ marked:true })
}
