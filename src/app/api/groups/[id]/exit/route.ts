import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, round2 } from '@/lib/api-helpers'

const schema = z.object({
  memberId: z.string().uuid(),
  reason: z.string().max(300).optional(),
})

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { memberId, reason } = p.data

  const { data: member } = await supa.from('group_members')
    .select('*, groups(*)').eq('id', memberId).eq('group_id', params.id).maybeSingle()
  if (!member) return apiErr('Member not found in this group', 404)
  const g = member.groups as any
  const isAdmin = g.created_by === auth.userId
  const isSelf = member.user_id === auth.userId
  if (!isAdmin && !isSelf) return apiErr('Not authorized', 403)
  if (['exited', 'forfeit'].includes(member.status)) return apiErr('Member has already exited', 400)

  // Debt: rounds still to run AFTER the current one × contribution,
  // only when the member already collected their pot.
  let debt = 0
  if (member.has_collected && g.cycle_status === 'active') {
    const { count: activeCount } = await supa.from('group_members')
      .select('id', { count: 'exact', head: true })
      .eq('group_id', params.id).eq('status', 'active').eq('waitlist', false)
    const roundsAfterCurrent = Math.max(0, (activeCount ?? 0) - g.current_round)
    debt = round2(roundsAfterCurrent * Number(g.amount))
  }

  const collateralRefundPending = !member.has_collected && member.collateral_paid && Number(g.collateral) > 0

  const { error } = await supa.from('group_members').update({
    status: member.has_collected ? 'forfeit' : 'exited',
    debt,
    exited_at: new Date().toISOString(),
    exit_reason: reason ?? null,
  }).eq('id', memberId).eq('group_id', params.id)
  if (error) return apiErr('Failed to exit member', 500)

  await supa.rpc('recalculate_trust_score', { p_user_id: member.user_id })
  await supa.from('group_logs').insert({
    group_id: params.id, user_id: auth.userId, type: 'forfeit',
    text: member.has_collected
      ? `Member forfeited after collecting. Debt GHS ${debt.toFixed(2)} recorded.${reason ? ` Reason: ${reason}` : ''}`
      : `Member exited before collecting.${collateralRefundPending ? ` Collateral refund of GHS ${Number(g.collateral).toFixed(2)} is pending admin processing — not yet paid.` : ''}${reason ? ` Reason: ${reason}` : ''}`,
  })

  if (collateralRefundPending) {
    // Honest pending state: no transfer is attempted here.
    await supa.from('notifications').insert({
      user_id: member.user_id, type: 'system', title: 'Collateral Refund Pending',
      body: `You exited "${g.name}" before collecting. Your GHS ${Number(g.collateral).toFixed(2)} collateral refund is pending and has not been paid yet. The group admin will process it.`,
    })
  }
  if (member.has_collected && debt > 0) {
    await supa.from('notifications').insert({
      user_id: member.user_id, type: 'forfeit', title: 'Exit Debt Recorded',
      body: `You exited "${g.name}" after collecting. A debt of GHS ${debt.toFixed(2)} for the remaining rounds has been recorded.`,
    })
  }

  // Waitlist promotion ONLY while filling — never into an active cycle,
  // where positions/pots are already fixed.
  let promoted: string | null = null
  if (g.cycle_status === 'filling' && !member.waitlist) {
    const { data: waiter } = await supa.from('group_members')
      .select('*, users(name)').eq('group_id', params.id).eq('waitlist', true)
      .eq('status', 'waitlist').order('joined_at', { ascending: true }).limit(1).maybeSingle()
    if (waiter) {
      await supa.from('group_members')
        .update({ status: 'active', position: member.position, waitlist: false }).eq('id', waiter.id)
      promoted = waiter.id
      await supa.from('group_logs').insert({
        group_id: params.id, user_id: null, type: 'waitlist',
        text: `${(waiter.users as any)?.name ?? 'Waitlist member'} promoted to position #${member.position}.`,
      })
      await supa.rpc('maybe_start_group', { p_group_id: params.id })
    }
  }

  return apiOk({ exited: true, debt, collateralRefundPending, promoted })
}
