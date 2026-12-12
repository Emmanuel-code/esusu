import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'
import { guarantorCap, ghs, guarantorEligible } from '@/lib/failsafe'
import { notify, groupLog, audit, openDebtTotal } from '@/lib/failsafe-server'

const schema = z.object({
  collectorMemberId: z.string().uuid().optional(),
  guarantorMemberId: z.string().uuid(),
})

// Request a guarantor for an early collector. Cap is server-derived:
// contributions still owed after collecting. No client amounts.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)

  const { data: group } = await supa.from('groups').select('*').eq('id', params.id).maybeSingle()
  if (!group) return apiErr('Group not found', 404)
  if (group.guarantor_required === false)
    return apiErr('This group admin turned off the guarantor requirement', 400)
  if (group.cycle_status === 'complete') return apiErr('Cycle is complete', 400)

  const { data: members } = await supa.from('group_members')
    .select('*, users(id,name,trust_score,total_payments,rounds_completed,verification_status)')
    .eq('group_id', params.id).eq('status', 'active').eq('waitlist', false)
  const actives = members ?? []
  const collector = p.data.collectorMemberId
    ? actives.find((m: any) => m.id === p.data.collectorMemberId)
    : actives.find((m: any) => m.user_id === auth.userId)
  if (!collector) return apiErr('Collector is not an active member of this group', 404)
  if (collector.user_id !== auth.userId && group.created_by !== auth.userId)
    return apiErr('Only the collector or group admin can request a guarantor', 403)

  const guarantor = actives.find((m: any) => m.id === p.data.guarantorMemberId)
  if (!guarantor) return apiErr('Guarantor is not an active member of this group', 404)
  if (guarantor.id === collector.id) return apiErr('You cannot guarantee yourself', 400)
  if (guarantor.position === collector.position)
    return apiErr('Guarantor cannot be in the same payout slot', 400)
  const gu = guarantor.users as any
  const capPreview = guarantorCap(Number(group.amount), collector.position, actives.length)
  const { data: liveGuarantees } = await supa.from('group_guarantors')
    .select('cap_amount,charged_amount,member_id,group_id')
    .eq('guarantor_user_id', guarantor.user_id).in('status', ['pending', 'accepted', 'charged'])
  const { data: reciprocal } = await supa.from('group_guarantors').select('id')
    .eq('guarantor_user_id', collector.user_id)
    .in('status', ['pending', 'accepted', 'charged']).limit(1)
  // Reciprocal = collector guarantees the would-be guarantor (any group).
  let isReciprocal = false
  if ((reciprocal?.length ?? 0) > 0) {
    const { data: recRows } = await supa.from('group_guarantors')
      .select('member_id').eq('guarantor_user_id', collector.user_id)
      .in('status', ['pending', 'accepted', 'charged'])
    const memberIds = (recRows ?? []).map((r: any) => r.member_id)
    if (memberIds.length) {
      const { data: recMembers } = await supa.from('group_members')
        .select('id').in('id', memberIds).eq('user_id', guarantor.user_id)
      isReciprocal = (recMembers?.length ?? 0) > 0
    }
  }
  const ineligible = guarantorEligible({
    profile: { trustScore: gu?.trust_score, totalPayments: gu?.total_payments,
      roundsCompleted: gu?.rounds_completed, verificationStatus: gu?.verification_status },
    defaultFlag: guarantor.default_flag,
    openDebt: await openDebtTotal(supa, guarantor.user_id),
    liveGuarantees: liveGuarantees?.length ?? 0,
    aggregateExposure: (liveGuarantees ?? []).reduce((sum: number, r: any) =>
      sum + Math.max(0, Number(r.cap_amount) - Number(r.charged_amount ?? 0)), 0),
    newCap: capPreview, reciprocal: isReciprocal,
  })
  if (ineligible) return apiErr(ineligible, 400)

  const { data: existing } = await supa.from('group_guarantors').select('id,status')
    .eq('group_id', params.id).eq('member_id', collector.id)
    .in('status', ['pending', 'accepted', 'charged']).maybeSingle()
  if (existing) return apiErr(`A guarantor arrangement already exists (${existing.status})`, 409)
  const { data: busy } = await supa.from('group_guarantors').select('id')
    .eq('group_id', params.id).eq('guarantor_member_id', guarantor.id)
    .in('status', ['pending', 'accepted', 'charged']).maybeSingle()
  if (busy) return apiErr('That member is already guaranteeing someone in this group', 409)

  const cap = guarantorCap(Number(group.amount), collector.position, actives.length)
  const { data: row, error } = await supa.from('group_guarantors').insert({
    group_id: params.id, member_id: collector.id,
    guarantor_member_id: guarantor.id, guarantor_user_id: guarantor.user_id,
    cap_amount: cap, status: 'pending', requested_by: auth.userId,
  }).select().single()
  if (error || !row) return apiErr('Failed to create guarantor request', 500)

  await notify(supa, guarantor.user_id, 'system', 'Guarantor request',
    `You are asked to guarantee ${(collector.users as any)?.name ?? 'a member'} in "${group.name}" up to ${ghs(cap)}. If they collect and then default, you will be charged up to that amount. Open the group to accept or decline — nothing is agreed until you accept.`,
    `/groups/${params.id}`)
  await groupLog(supa, params.id, auth.userId, 'info',
    `Guarantor requested for position #${collector.position} (cap ${ghs(cap)}). Waiting for acceptance.`)
  await audit(supa, auth.userId, 'guarantor_requested', {
    targetType: 'group_guarantor', targetId: row.id, groupId: params.id,
    detail: { collectorMemberId: collector.id, guarantorMemberId: guarantor.id, cap },
  })
  return apiOk({ guarantorId: row.id, capAmount: cap, status: 'pending' }, 201)
}
