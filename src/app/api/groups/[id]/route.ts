import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth, toCamel, enrichGroup } from '@/lib/api-helpers'

const SELECT = `
  *,
  group_members(*, users(id, name, avatar_url, trust_score, phone)),
  group_logs(id, type, text, created_at),
  rounds(
    id, round_number, collector_id, due_date, payout_date, status, total_pot, total_collected,
    round_contributions(id, member_id, amount_due, amount_paid, is_exempt, late_fee_applied, due_date, paid_at),
    early_withdrawals(id, member_id, amount, note, withdrawn_at)
  )
` 

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  const { data, error } = await auth.supabase
    .from('groups').select(SELECT).eq('id', params.id).single()

  if (error || !data) return apiErr('Group not found', 404)

  const isMember = (data.group_members as any[]).some((m:any) => m.user_id === auth.userId)
  if (!isMember) return apiErr('Not a member of this group', 403)

  return apiOk(enrichGroup(toCamel(data) as any, auth.userId))
}
