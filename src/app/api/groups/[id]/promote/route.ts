import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const { data:group } = await auth.supabase.from('groups').select('created_by').eq('id', params.id).single()
  if (!group || group.created_by !== auth.userId) return apiErr('Not authorized', 403)
  const { memberId } = await req.json().catch(()=>({}))
  if (!memberId) return apiErr('memberId required', 400)
  const { data:member } = await auth.supabase.from('group_members').select('*, users(name)').eq('id', memberId).single()
  if (!member) return apiErr('Member not found', 404)
  await auth.supabase.from('group_members').update({ status:'active', waitlist:false }).eq('id', memberId)
  await auth.supabase.from('group_logs').insert({
    group_id:params.id, user_id:auth.userId, type:'waitlist',
    text:`${(member.users as any)?.name ?? 'Member'} promoted from waitlist to active rotation.`,
  })
  return apiOk({ promoted:true })
}
 