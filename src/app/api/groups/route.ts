import { NextRequest } from 'next/server'
import { z } from 'zod'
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

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  // Step 1: get group IDs the user belongs to
  const { data: memberRows } = await auth.supabase
    .from('group_members').select('group_id').eq('user_id', auth.userId)
  const groupIds = (memberRows ?? []).map((r: any) => r.group_id as string)
  if (groupIds.length === 0) return apiOk([])

  // Step 2: fetch those groups with all related data
  const { data, error } = await auth.supabase
    .from('groups').select(SELECT)
    .in('id', groupIds)
    .order('created_at', { ascending: false })

  if (error) return apiErr('Failed to fetch groups', 500)
  return apiOk((data ?? []).map((g: any) => enrichGroup(toCamel(g) as any, auth.userId)))
}

const createSchema = z.object({
  name: z.string().min(2).max(60),
  emoji: z.string().optional().default('🌍'),
  frequency: z.enum(['daily', 'weekly', 'biweekly', 'monthly']),
  amount: z.number().positive().max(100000),
  maxMembers: z.number().int().min(2).max(50),
  collateral: z.number().min(0),
  lateFee: z.number().min(0),
  graceDays: z.number().int().min(0).max(30),
})

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  const p = createSchema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { name, emoji, frequency, amount, maxMembers, collateral, lateFee, graceDays } = p.data

  // Explicitly generate a clean invite code (8 chars)
  const crypto = require('crypto')
  const inviteCode = crypto.randomBytes(4).toString('hex').toUpperCase()

  const { data: group, error } = await auth.supabase.from('groups').insert({
    name, emoji, created_by: auth.userId, frequency, amount,
    max_members: maxMembers, collateral, late_fee: lateFee, grace_days: graceDays,
    invite_code: inviteCode
  }).select().single()

  if (error || !group) {
    console.error('[groups/create] Error:', error)
    return apiErr('Failed to create group: ' + (error?.message ?? 'Unknown error'), 500)
  }

  // Add creator as member #1 (active, not waitlist)
  const { error: memberError } = await auth.supabase.from('group_members').insert({
    group_id: group.id,
    user_id: auth.userId,
    position: 1,
    status: 'active',
    collateral_paid: false,
    waitlist: false
  })

  if (memberError) {
    console.error('[groups/create] Member add error:', memberError)
    // We created the group but failed to add the creator. 
    // This is bad state, but for now we report it clearly.
    return apiErr('Group created but failed to join you as member #1: ' + memberError.message, 500)
  }

  await auth.supabase.from('group_logs').insert({
    group_id: group.id, user_id: auth.userId, type: 'info',
    text: `Group "${name}" created. Waiting for ${maxMembers} members.`,
  })

  return apiOk(toCamel(group), 201)
}
