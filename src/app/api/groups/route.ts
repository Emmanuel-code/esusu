import { NextRequest } from 'next/server'
import { randomBytes } from 'crypto'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, toCamel, round2, isPremiumActive } from '@/lib/api-helpers'
import { GROUP_SELECT, presentGroup } from '@/lib/groups'

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  // Only active (non-waitlist) members keep read access.
  const { data: memberRows } = await auth.supabase
    .from('group_members').select('group_id')
    .eq('user_id', auth.userId).eq('status', 'active').eq('waitlist', false)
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
  collateral: money.min(0).max(100000),
  lateFee: money.min(0).max(100000),
  graceDays: z.number().int().min(0).max(30),
})

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const p = createSchema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { name, emoji, frequency, maxMembers, graceDays } = p.data
  const amount = round2(p.data.amount)
  const collateral = round2(p.data.collateral)
  const lateFee = round2(p.data.lateFee)
  if (amount <= 0) return apiErr('Amount must be greater than 0', 400)

  const inviteCode = randomBytes(6).toString('hex').toUpperCase() // 12 chars
  const { data: group, error } = await auth.supabase.from('groups').insert({
    name, emoji, created_by: auth.userId, frequency, amount,
    max_members: maxMembers, collateral, late_fee: lateFee, grace_days: graceDays,
    invite_code: inviteCode,
  }).select().single()
  if (error || !group) return apiErr('Failed to create group', 500)

  const { data: me } = await auth.supabase.from('users')
    .select('is_premium,premium_expires_at').eq('id', auth.userId).maybeSingle()
  const { error: memberError } = await auth.supabase.from('group_members').insert({
    group_id: group.id, user_id: auth.userId, position: 1, status: 'active',
    collateral_paid: collateral === 0, // nothing to pay = already satisfied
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
  return apiOk(toCamel(group), 201)
}
