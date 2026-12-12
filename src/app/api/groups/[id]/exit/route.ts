import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, round2 } from '@/lib/api-helpers'
import { applyDefault, refundCollateral, audit, flagFraud, notify } from '@/lib/failsafe-server'
import { ghs } from '@/lib/failsafe'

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

  const { error } = await supa.from('group_members').update({
    status: member.has_collected ? 'forfeit' : 'exited',
    exited_at: new Date().toISOString(),
    exit_reason: reason ?? null,
  }).eq('id', memberId).eq('group_id', params.id)
  if (error) return apiErr('Failed to exit member', 500)

  // Fail-safe: seize collateral against exit debt, charge guarantor,
  // record the rest. Idempotent per member exit.
  let seized = 0, guarantorCharged = 0, outstanding = debt
  if (member.has_collected && debt > 0) {
    const res = await applyDefault(supa, {
      group: g, member, owed: debt, kind: 'exit',
      reason: `Exited after collecting${reason ? `: ${reason}` : ''}`,
      sourceKey: `exit:${member.id}`, actorId: auth.userId,
    })
    seized = res.seized; guarantorCharged = res.guarantorCharged; outstanding = res.outstanding
    // Rapid join-collect-exit pattern → admin flag.
    const joinedDays = (Date.now() - new Date(member.joined_at).getTime()) / 86400000
    if (joinedDays < 14) {
      await flagFraud(supa, 'rapid_join_collect_exit',
        `Member joined, collected and exited within ${Math.max(1, Math.round(joinedDays))} day(s) leaving ${ghs(outstanding)} outstanding.`,
        { userId: member.user_id, groupId: params.id, sourceKey: `rapid-exit:${member.id}` })
    }
  } else {
    await supa.rpc('recalculate_trust_score', { p_user_id: member.user_id })
    await supa.from('group_logs').insert({
      group_id: params.id, user_id: auth.userId, type: 'exit',
      text: `Member exited before collecting.${reason ? ` Reason: ${reason}` : ''}`,
    })
  }

  // Refund any collateral remainder (clean exit or after seizure).
  const { data: freshMember } = await supa.from('group_members').select('*').eq('id', memberId).maybeSingle()
  let refund: { status: string; amount: number; detail: string } = { status: 'none', amount: 0, detail: '' }
  if (freshMember && Number(freshMember.collateral_balance ?? 0) > 0) {
    refund = await refundCollateral(supa, { group: g, member: freshMember, reason: 'exit' })
    if (refund.status === 'pending') {
      await notify(supa, member.user_id, 'system', 'Collateral refund pending',
        `Your ${ghs(refund.amount)} collateral remainder from "${g.name}" is pending: ${refund.detail}. It has not been paid yet.`)
    }
  }
  const collateralRefundPending = refund.status === 'pending'
  await audit(supa, auth.userId, 'member_exit', {
    targetType: 'group_member', targetId: memberId, groupId: params.id,
    detail: { debt, seized, guarantorCharged, outstanding, refundStatus: refund.status },
    reason: reason ?? undefined,
  })

  // Waitlist promotion ONLY while filling — never into an active cycle,
  // where positions/pots are already fixed.
  let promoted: string | null = null
  if (g.cycle_status === 'filling' && !member.waitlist) {
    const { data: waiter } = await supa.from('group_members')
      .select('*, users(name)').eq('group_id', params.id).eq('waitlist', true)
      .eq('status', 'waitlist').order('joined_at', { ascending: true }).limit(1).maybeSingle()
    if (waiter) {
      await supa.from('group_members')
        .update({ status: g.pay_before_join ? 'pending_payment' : 'active', position: member.position, waitlist: false }).eq('id', waiter.id)
      promoted = waiter.id
      await supa.from('group_logs').insert({
        group_id: params.id, user_id: null, type: 'waitlist',
        text: `${(waiter.users as any)?.name ?? 'Waitlist member'} promoted to position #${member.position}.`,
      })
      await supa.rpc('maybe_start_group', { p_group_id: params.id })
    }
  }

  return apiOk({ exited: true, debt, seized, guarantorCharged, outstanding, collateralRefundPending, refund, promoted })
}
