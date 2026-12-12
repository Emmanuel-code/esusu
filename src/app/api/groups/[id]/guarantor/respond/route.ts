import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'
import { ghs, guarantorEligible, guarantorCap } from '@/lib/failsafe'
import { notify, groupLog, audit, openDebtTotal } from '@/lib/failsafe-server'

const schema = z.object({ guarantorId: z.string().uuid(), accept: z.boolean() })

// Only the named guarantor can accept/decline; consent text with the
// exact cap is captured server-side at accept time.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)

  const { data: row } = await supa.from('group_guarantors').select('*')
    .eq('id', p.data.guarantorId).eq('group_id', params.id).maybeSingle()
  if (!row) return apiErr('Guarantor request not found', 404)
  if (row.guarantor_user_id !== auth.userId)
    return apiErr('Only the named guarantor can respond', 403)
  if (row.status !== 'pending') return apiErr(`Request already ${row.status}`, 409)

  const { data: group } = await supa.from('groups').select('*').eq('id', params.id).maybeSingle()
  if (!group) return apiErr('Group not found', 404)
  if (p.data.accept) {
    // Recheck eligibility + caps at accept time: things may have
    // changed since the request was created.
    const { data: gMember } = await supa.from('group_members').select('*')
      .eq('id', row.guarantor_member_id).eq('group_id', params.id).maybeSingle()
    if (!gMember || gMember.status !== 'active' || gMember.waitlist)
      return apiErr('You are not an active member of this group, so you cannot guarantee.', 403)
    if (row.member_id === row.guarantor_member_id)
      return apiErr('You cannot guarantee yourself.', 403)
    const { data: collectorMember } = await supa.from('group_members').select('*')
      .eq('id', row.member_id).eq('group_id', params.id).maybeSingle()
    if (!collectorMember || collectorMember.status !== 'active')
      return apiErr('The member you would guarantee is no longer active in this group.', 409)
    const { data: gu } = await supa.from('users')
      .select('trust_score,total_payments,rounds_completed,created_at,verification_status')
      .eq('id', auth.userId).maybeSingle()
    const { data: live } = await supa.from('group_guarantors')
      .select('cap_amount,charged_amount').eq('guarantor_user_id', auth.userId)
      .in('status', ['accepted', 'charged'])
    const { data: reciprocal } = await supa.from('group_guarantors').select('id')
      .eq('group_id', params.id).eq('member_id', row.guarantor_member_id)
      .eq('guarantor_member_id', row.member_id)
      .in('status', ['accepted', 'charged']).limit(1)
    const ineligible = guarantorEligible({
      profile: { trustScore: gu?.trust_score, totalPayments: gu?.total_payments,
        roundsCompleted: gu?.rounds_completed, createdAt: gu?.created_at,
        verificationStatus: gu?.verification_status },
      defaultFlag: !!gMember.default_flag,
      openDebt: await openDebtTotal(supa, auth.userId),
      liveGuarantees: live?.length ?? 0,
      aggregateExposure: (live ?? []).reduce((sum: number, r: any) =>
        sum + Math.max(0, Number(r.cap_amount) - Number(r.charged_amount ?? 0)), 0),
      newCap: Number(row.cap_amount),
      reciprocal: (reciprocal?.length ?? 0) > 0,
    })
    if (ineligible) return apiErr(ineligible, 403)
    const { count: memberCount } = await supa.from('group_members')
      .select('id', { count: 'exact', head: true })
      .eq('group_id', params.id).eq('status', 'active').eq('waitlist', false)
    const owedAfterCollect = guarantorCap(Number(group.amount),
      collectorMember.position, memberCount ?? 0)
    if (Number(row.cap_amount) < owedAfterCollect)
      return apiErr(`This guarantee cap (${ghs(Number(row.cap_amount))}) is below the ${ghs(owedAfterCollect)} the collector will still owe after collecting, so it cannot be accepted. Ask for a new request with adequate cover.`, 409)
  }
  const { data: collector } = await supa.from('group_members')
    .select('user_id, users(name)').eq('id', row.member_id).maybeSingle()
  const collectorName = (collector as any)?.users?.name ?? 'the collector'
  const consent = p.data.accept
    ? `I agree to guarantee ${collectorName} in "${group?.name}" up to ${ghs(Number(row.cap_amount))}. If they collect and then default, eSusu may charge me up to that amount, first from my collateral, then as a recorded debt.`
    : null

  const { data: claimed } = await supa.from('group_guarantors').update({
    status: p.data.accept ? 'accepted' : 'declined',
    consent_text: consent,
    accepted_at: p.data.accept ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  }).eq('id', row.id).eq('status', 'pending').select('id').maybeSingle()
  if (!claimed) return apiErr('Request already answered', 409)

  if (collector?.user_id) {
    await notify(supa, collector.user_id, 'system',
      p.data.accept ? 'Guarantor accepted' : 'Guarantor declined',
      p.data.accept
        ? `Your guarantor accepted cover up to ${ghs(Number(row.cap_amount))} in "${group?.name}".`
        : `Your guarantor request in "${group?.name}" was declined. Ask another verified member.`,
      `/groups/${params.id}`)
  }
  await groupLog(supa, params.id, auth.userId, 'info',
    p.data.accept
      ? `Guarantor accepted cover up to ${ghs(Number(row.cap_amount))} for ${collectorName}.`
      : `Guarantor request for ${collectorName} declined.`)
  await audit(supa, auth.userId, p.data.accept ? 'guarantor_accepted' : 'guarantor_declined', {
    targetType: 'group_guarantor', targetId: row.id, groupId: params.id,
    detail: { cap: Number(row.cap_amount), consent },
  })
  return apiOk({ status: p.data.accept ? 'accepted' : 'declined', capAmount: Number(row.cap_amount) })
}
