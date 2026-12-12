import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, round2 } from '@/lib/api-helpers'
import { groupRulesSnapshot, effectiveCollateralDue, CURRENT_RULES_VERSION, effectiveEarlyWithdrawalFeePercent } from '@/lib/failsafe'
import { notify, groupLog, audit } from '@/lib/failsafe-server'

const money = z.number().finite()
const schema = z.object({
  amount: money.positive().max(100000).optional(),
  frequency: z.enum(['daily', 'weekly', 'biweekly', 'monthly']).optional(),
  maxMembers: z.number().int().min(2).max(50).optional(),
  collateral: money.min(0).max(100000).optional(),
  lateFee: money.min(0).max(100000).optional(),
  graceDays: z.number().int().min(0).max(30).optional(),
  payBeforeJoin: z.boolean().optional(),
  guarantorRequired: z.boolean().optional(),
  earlyWithdrawalAllowed: z.boolean().optional(),
  earlyWithdrawalFeePercent: z.number().min(0).max(10).optional(),
  newMemberCollectLast: z.boolean().optional(),
  trustedCircle: z.boolean().optional(),
})

// Admin edits group rules ONLY before the cycle starts. Every edit is
// a new rules version: members must re-accept before collecting.
// Platform fraud minimums (ID, one account, payout name-match,
// new-member collateral floor) are not editable here at all.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  if (Object.keys(p.data).length === 0) return apiErr('No rule changes supplied', 400)

  const { data: group } = await supa.from('groups').select('*').eq('id', params.id).maybeSingle()
  if (!group) return apiErr('Group not found', 404)
  if (group.created_by !== auth.userId) return apiErr('Only the group admin can edit rules', 403)
  if (group.cycle_status !== 'filling')
    return apiErr('Rules are locked once the cycle is running', 409)

  const { count: memberCount } = await supa.from('group_members')
    .select('id', { count: 'exact', head: true })
    .eq('group_id', params.id).in('status', ['active', 'pending_payment']).eq('waitlist', false)
  if (p.data.maxMembers !== undefined && p.data.maxMembers < (memberCount ?? 0))
    return apiErr(`Max members cannot go below the ${memberCount} already joined`, 400)

  const nextVersion = Math.max(Number(group.rules_version ?? CURRENT_RULES_VERSION), CURRENT_RULES_VERSION) + 1
  const update: Record<string, unknown> = { rules_version: nextVersion, updated_at: new Date().toISOString() }
  if (p.data.amount !== undefined) update.amount = round2(p.data.amount)
  if (p.data.frequency !== undefined) update.frequency = p.data.frequency
  if (p.data.maxMembers !== undefined) update.max_members = p.data.maxMembers
  if (p.data.collateral !== undefined) update.collateral = round2(p.data.collateral)
  if (p.data.lateFee !== undefined) update.late_fee = round2(p.data.lateFee)
  if (p.data.graceDays !== undefined) update.grace_days = p.data.graceDays
  if (p.data.payBeforeJoin !== undefined) update.pay_before_join = p.data.payBeforeJoin
  if (p.data.guarantorRequired !== undefined) update.guarantor_required = p.data.guarantorRequired
  if (p.data.earlyWithdrawalAllowed !== undefined) update.early_withdrawal_allowed = p.data.earlyWithdrawalAllowed
  if (p.data.earlyWithdrawalFeePercent !== undefined) update.early_withdrawal_fee_percent = effectiveEarlyWithdrawalFeePercent(p.data.earlyWithdrawalFeePercent)
  if (p.data.newMemberCollectLast !== undefined) update.new_member_collect_last = p.data.newMemberCollectLast
  if (p.data.trustedCircle !== undefined) update.trusted_circle = p.data.trustedCircle

  const { data: updated, error } = await supa.from('groups').update(update)
    .eq('id', params.id).eq('cycle_status', 'filling').select().single()
  if (error || !updated) return apiErr('Failed to update rules', 500)

  // Refresh per-member collateral due under the new rules (floor applies).
  const { data: members } = await supa.from('group_members')
    .select('id,user_id,collateral_paid,users(trust_score,total_payments,rounds_completed)')
    .eq('group_id', params.id).in('status', ['active', 'pending_payment', 'waitlist'])
  for (const m of members ?? []) {
    const u = (m as any).users ?? {}
    const due = effectiveCollateralDue(Number(updated.collateral), Number(updated.amount), {
      trustScore: u.trust_score, totalPayments: u.total_payments, roundsCompleted: u.rounds_completed,
    }, updated.trusted_circle === true)
    await supa.from('group_members').update({
      collateral_due: due,
      collateral_paid: due === 0 ? true : m.collateral_paid && Number(updated.collateral) <= Number(group.collateral),
    }).eq('id', m.id)
    if (m.user_id !== auth.userId) {
      await notify(supa, m.user_id, 'system', 'Group rules changed',
        `The admin changed the rules of "${updated.name}" (version ${nextVersion}). Read and accept the new rules in the group before the cycle starts.`,
        `/groups/${params.id}`)
    }
  }

  const snap = groupRulesSnapshot({
    name: updated.name, amount: Number(updated.amount), frequency: updated.frequency,
    maxMembers: updated.max_members, collateral: Number(updated.collateral),
    lateFee: Number(updated.late_fee), graceDays: updated.grace_days,
    platformFeePercent: updated.platform_fee_percent,
    payBeforeJoin: updated.pay_before_join, guarantorRequired: updated.guarantor_required,
    earlyWithdrawalAllowed: updated.early_withdrawal_allowed,
    earlyWithdrawalFeePercent: updated.early_withdrawal_fee_percent,
    newMemberCollectLast: updated.new_member_collect_last,
    rulesVersion: nextVersion, trustedCircle: updated.trusted_circle,
  })
  await groupLog(supa, params.id, auth.userId, 'info',
    `Admin updated group rules to version ${nextVersion}. Members must re-accept.`)
  await audit(supa, auth.userId, 'group_rules_edited', {
    targetType: 'group', targetId: params.id, groupId: params.id,
    detail: { changes: p.data, rulesVersion: nextVersion },
  })
  return apiOk({ rulesVersion: nextVersion, rules: snap })
}
