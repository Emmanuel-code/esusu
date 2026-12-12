import { NextRequest } from 'next/server'
import { randomBytes } from 'crypto'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, toCamel, round2, isPremiumActive } from '@/lib/api-helpers'
import { GROUP_SELECT, presentGroup } from '@/lib/groups'
import { GROUP_RULE_DEFAULTS, effectiveCollateralDue, CURRENT_RULES_VERSION, velocityExceeded, effectiveEarlyWithdrawalFeePercent } from '@/lib/failsafe'
import { standingBlock, recordRulesAcceptance, audit } from '@/lib/failsafe-server'

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  // Only active (non-waitlist) members keep read access.
  const { data: memberRows } = await auth.supabase
    .from('group_members').select('group_id')
    .eq('user_id', auth.userId).in('status', ['active', 'pending_payment']).eq('waitlist', false)
  const groupIds = (memberRows ?? []).map((r: any) => r.group_id as string)
  if (groupIds.length === 0) return apiOk([])

  const { data, error } = await auth.supabase
    .from('groups').select(GROUP_SELECT)
    .in('id', groupIds)
    .order('created_at', { ascending: false })
  if (error) return apiErr('Failed to fetch groups', 500)
  return apiOk((data ?? []).map((g: any) => presentGroup(g, auth.userId)))
}

const money = z.number().finite()
const createSchema = z.object({
  name: z.string().trim().min(2).max(60),
  emoji: z.string().max(8).optional().default('🌍'),
  frequency: z.enum(['daily', 'weekly', 'biweekly', 'monthly']),
  amount: money.positive().max(100000),
  maxMembers: z.number().int().min(2).max(50),
  collateral: money.min(0).max(100000).optional(),
  lateFee: money.min(0).max(100000).optional(),
  graceDays: z.number().int().min(0).max(30).optional(),
  payBeforeJoin: z.boolean().optional(),
  guarantorRequired: z.boolean().optional(),
  earlyWithdrawalAllowed: z.boolean().optional(),
  earlyWithdrawalFeePercent: z.number().min(0).max(10).optional(),
  newMemberCollectLast: z.boolean().optional(),
  trustedCircle: z.boolean().optional(),
  acceptedRules: z.literal(true),
})

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const p = createSchema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { name, emoji, frequency, maxMembers } = p.data
  const graceDays = p.data.graceDays ?? GROUP_RULE_DEFAULTS.graceDays
  const amount = round2(p.data.amount)
  // Admin-set rules with safe defaults; platform floors still apply.
  const trustedCircle = p.data.trustedCircle ?? false
  const collateral = round2(p.data.collateral ?? (trustedCircle ? 0 : amount * GROUP_RULE_DEFAULTS.collateralMultiplier))
  const lateFee = round2(p.data.lateFee ?? GROUP_RULE_DEFAULTS.lateFee)
  const payBeforeJoin = p.data.payBeforeJoin ?? GROUP_RULE_DEFAULTS.payBeforeJoin
  if (amount <= 0) return apiErr('Amount must be greater than 0', 400)

  const block = await standingBlock(auth.supabase, auth.userId)
  if (block) return apiErr(block, 403)
  const dayAgo = new Date(Date.now() - 86400000).toISOString()
  const { count: joinedToday } = await auth.supabase.from('group_members')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', auth.userId).gte('joined_at', dayAgo)
  if (velocityExceeded('groupsJoinedPerDay', joinedToday ?? 0))
    return apiErr('Daily limit reached: you can join or create at most 3 groups per day (fraud prevention). Try tomorrow or contact support.', 429)

  const inviteCode = randomBytes(6).toString('hex').toUpperCase() // 12 chars
  const { data: group, error } = await auth.supabase.from('groups').insert({
    name, emoji, created_by: auth.userId, frequency, amount,
    max_members: maxMembers, collateral, late_fee: lateFee, grace_days: graceDays,
    invite_code: inviteCode, rules_version: CURRENT_RULES_VERSION,
    pay_before_join: payBeforeJoin,
    guarantor_required: p.data.guarantorRequired ?? GROUP_RULE_DEFAULTS.guarantorRequired,
    early_withdrawal_allowed: p.data.earlyWithdrawalAllowed ?? GROUP_RULE_DEFAULTS.earlyWithdrawalAllowed,
    early_withdrawal_fee_percent: effectiveEarlyWithdrawalFeePercent(p.data.earlyWithdrawalFeePercent ?? GROUP_RULE_DEFAULTS.earlyWithdrawalFeePercent),
    new_member_collect_last: p.data.newMemberCollectLast ?? GROUP_RULE_DEFAULTS.newMemberCollectLast,
    trusted_circle: trustedCircle,
  }).select().single()
  if (error || !group) return apiErr('Failed to create group', 500)

  const { data: me } = await auth.supabase.from('users')
    .select('is_premium,premium_expires_at,trust_score,total_payments,rounds_completed').eq('id', auth.userId).maybeSingle()
  const collateralDue = effectiveCollateralDue(collateral, amount, {
    trustScore: me?.trust_score, totalPayments: me?.total_payments, roundsCompleted: me?.rounds_completed,
  }, trustedCircle)
  const { error: memberError } = await auth.supabase.from('group_members').insert({
    group_id: group.id, user_id: auth.userId, position: 1,
    status: payBeforeJoin ? 'pending_payment' : 'active',
    collateral_paid: collateralDue === 0,
    collateral_due: collateralDue,
    is_premium: isPremiumActive(me), waitlist: false,
  })
  if (memberError) {
    await auth.supabase.from('groups').delete().eq('id', group.id)
    return apiErr('Failed to create group', 500)
  }

  await auth.supabase.from('group_logs').insert({
    group_id: group.id, user_id: auth.userId, type: 'info',
    text: `Group "${name}" created. Waiting for ${maxMembers} members.`,
  })
  await recordRulesAcceptance(auth.supabase, auth.userId, group)
  await audit(auth.supabase, auth.userId, 'group_created', {
    targetType: 'group', targetId: group.id, groupId: group.id,
    detail: { amount, collateral, payBeforeJoin, rulesVersion: CURRENT_RULES_VERSION },
  })
  return apiOk(toCamel(group), 201)
}
