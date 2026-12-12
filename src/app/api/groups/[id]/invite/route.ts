import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, toCamel } from '@/lib/api-helpers'
import { AfricasTalking } from '@/lib/services'

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  const { data:group } = await auth.supabase.from('groups').select('*').eq('id', params.id).single()
  if (!group) return apiErr('Group not found', 404)
  if (group.created_by !== auth.userId) return apiErr('Only group admin can invite', 403)
  if (group.cycle_status === 'active') return apiErr('Cannot add members once cycle is active', 400)
 
  const schema = z.object({
    name:       z.string().min(2).max(80),
    phone:      z.string().optional(),
    isPremium:  z.boolean().default(false),
    asWaitlist: z.boolean().default(false),
  })
  const p = schema.safeParse(await req.json().catch(()=>null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { name, phone, isPremium, asWaitlist } = p.data

  // Look up user by phone if provided
  let invitedUserId: string | null = null
  if (phone) {
    const digits  = phone.replace(/\D/g,'')
    const cc      = group.invite_code ? digits.slice(0, -9) : ''
    // Try both raw phone and with country code prefix
    const { data:existing } = await auth.supabase.from('users')
      .select('id').or(`phone.eq.${phone},phone.eq.+${digits},phone.eq.${digits}`).maybeSingle()
    if (existing) invitedUserId = existing.id
  }

  // Count current active (non-waitlist) members
  const { count:activeCount } = await auth.supabase.from('group_members')
    .select('id', { count:'exact' }).eq('group_id', params.id).eq('status','active').neq('waitlist',true)

  const position = asWaitlist ? (activeCount ?? 0) + 100 : (activeCount ?? 0) + 1

  // Only insert if we have a real userId — otherwise record as pending invite
  if (!invitedUserId) {
    // Store invite without user_id — will be claimed when user signs up with this phone
    await auth.supabase.from('group_invites').insert({
      group_id:   params.id,
      invited_by: auth.userId,
      phone,
      name,
      is_premium: isPremium,
      as_waitlist:asWaitlist,
    }).select().maybeSingle()

    if (phone) {
      const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
      AfricasTalking.sendSms(
        phone,
        `Hi ${name.split(' ')[0]}, you've been invited to "${group.name}" Susu group. Join here: ${appUrl}/join/${group.invite_code}`
      ).catch(console.error)
    }
    return apiOk({ invited:true, pending:true, message:'Invite sent. Member will join when they sign up.' })
  }

  // User found — add directly as member
  const { data:member, error } = await auth.supabase.from('group_members').insert({
    group_id:       params.id,
    user_id:        invitedUserId,
    position,
    status:         asWaitlist ? 'waitlist' : 'active',
    is_premium:     isPremium,
    waitlist:       asWaitlist,
    collateral_paid:false,
  }).select().single()

  if (error || !member) return apiErr('Failed to add member', 500)

  await auth.supabase.from('group_logs').insert({
    group_id:group.id, user_id:auth.userId,
    type: asWaitlist ? 'waitlist' : 'join',
    text:`${name} ${asWaitlist ? 'added to waitlist' : 'invited'}. Collateral GHS ${group.collateral} required.`,
  })

  // Hybrid: Only send In-App Notification since user has an account
  await auth.supabase.from('notifications').insert({
    user_id: invitedUserId,
    type: 'system',
    title: '🤝 Group Invitation',
    body: `You've been ${asWaitlist ? 'added to the waitlist' : 'invited'} to "${group.name}". Collateral GHS ${group.collateral} required to activate.`,
    action_url: `/groups/${group.id}`
  })

  // Auto-start check
  await auth.supabase.rpc('maybe_start_group', { p_group_id:params.id })

  return apiOk(toCamel(member), 201)
}
