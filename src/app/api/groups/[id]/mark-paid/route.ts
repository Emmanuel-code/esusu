import { NextRequest } from 'next/server'
import { audit, casRow, notify } from '@/lib/failsafe-server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, round2 } from '@/lib/api-helpers'

const schema = z.object({
  memberId: z.string().uuid(),
  contributionId: z.string().uuid().optional(),
  amount: z.number().positive().max(1000000).optional(),
})

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase
  const { data: group } = await supa.from('groups').select('*').eq('id', params.id).maybeSingle()
  if (!group) return apiErr('Group not found', 404)
  if (group.created_by !== auth.userId) return apiErr('Only group admin can mark payments', 403)
  if (group.cycle_status !== 'active') return apiErr('Group cycle is not active', 400)

  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { memberId, contributionId } = p.data

  const { data: member } = await supa.from('group_members')
    .select('*, users(name)').eq('id', memberId).eq('group_id', params.id).maybeSingle()
  if (!member) return apiErr('Member not found in this group', 404)
  if (member.user_id === auth.userId)
    return apiErr('Admins cannot mark their own contribution as paid. Pay in the app or ask another admin/support.', 403)
  if (member.status !== 'active' || member.waitlist) return apiErr('Member is not active in the rotation', 400)

  const { data: round } = await supa.from('rounds').select('*')
    .eq('group_id', params.id).eq('round_number', group.current_round).maybeSingle()
  if (!round || round.status !== 'open') return apiErr('No open current round', 400)

  const { data: contrib } = await supa.from('round_contributions').select('*')
    .eq('round_id', round.id).eq('member_id', memberId).maybeSingle()
  if (!contrib) return apiErr('No contribution record for this member in the current round', 404)
  if (contributionId && contributionId !== contrib.id)
    return apiErr('contributionId does not belong to this member in the current round', 403)
  if (contrib.is_exempt) return apiErr('Collector is exempt this round', 400)

  const due = round2(Number(contrib.amount_due))
  const alreadyPaid = round2(Number(contrib.amount_paid))
  const remaining = round2(due - alreadyPaid)
  if (remaining <= 0) return apiErr('Already paid in full', 400)
  // amount = additional amount received now; default = full remainder.
  const received = p.data.amount !== undefined ? round2(p.data.amount) : remaining
  if (p.data.amount !== undefined && Math.abs(p.data.amount * 100 - Math.round(p.data.amount * 100)) > 1e-9)
    return apiErr('Amount must have at most 2 decimal places', 400)
  if (received > remaining) return apiErr(`Only GHS ${remaining.toFixed(2)} remains due`, 400)
  const newPaid = round2(alreadyPaid + received)

  // Manual mark = cash paid OUTSIDE eSusu (e.g. cash to admin). It
  // satisfies the obligation on paper but is NOT verified platform
  // cash and can never fund a Paystack payout (cash_paid unchanged).
  // CAS loop on amount_paid so a concurrent webhook credit is
  // never overwritten by a manual mark (or vice versa).
  let markedPaid = newPaid
  try {
    const res = await casRow(supa, 'round_contributions', contrib.id, 'amount_paid', (row) => {
      const remainingNow = round2(Number(row.amount_due) - Number(row.amount_paid))
      if (remainingNow <= 0) return null
      const add = Math.min(received, remainingNow)
      markedPaid = round2(Number(row.amount_paid) + add)
      return { amount_paid: markedPaid,
        manual_paid: round2(Number(row.manual_paid ?? 0) + add),
        paid_at: new Date().toISOString() }
    })
    if (!res?.applied) return apiErr('Already paid in full', 400)
  } catch { return apiErr('Failed to mark paid', 500) }

  const { data: contribs } = await supa.from('round_contributions').select('amount_paid').eq('round_id', round.id)
  const total = round2((contribs ?? []).reduce((s: number, c: any) => s + Number(c.amount_paid), 0))
  await supa.from('rounds').update({ total_collected: total }).eq('id', round.id)

  await supa.from('group_logs').insert({
    group_id: params.id, user_id: auth.userId, type: 'contribution',
    text: `Admin marked ${(member.users as any)?.name ?? 'member'} as paid GHS ${received.toFixed(2)} OUTSIDE eSusu for Round ${group.current_round} (manual, not platform cash — it does not fund the payout).`,
  })
  await audit(supa, auth.userId, 'mark_paid', {
    targetType: 'group_member', targetId: memberId, groupId: params.id,
    detail: { received, amountPaid: markedPaid, amountDue: due },
  })
  await notify(supa, member.user_id, 'payment', 'Marked as paid by admin',
    `Your group admin marked GHS ${received.toFixed(2)} as paid OUTSIDE eSusu for Round ${group.current_round}. If you did not pay this, contact support via the Support page.`,
    `/groups/${params.id}`)
  await supa.rpc('recalculate_trust_score', { p_user_id: member.user_id })
  return apiOk({ marked: true, amountPaid: markedPaid, amountDue: due, received, manual: true, warning: 'Manual marks do not fund the Paystack payout. The collector can only be paid from verified cash paid into eSusu.' })
}
