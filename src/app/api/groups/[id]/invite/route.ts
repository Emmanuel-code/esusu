import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, rateLimit } from '@/lib/api-helpers'
import { AfricasTalking } from '@/lib/services'
import { normalizeAnyPhone } from '@/lib/phone'

// NOTE: no isPremium — premium comes from the invitee's own account,
// never from the inviter's say-so. Existing users are NOT force-enrolled;
// they get a pending invite and accept it themselves via the join flow.
const schema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().max(24).optional(),
  asWaitlist: z.boolean().default(false),
})

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase

  const { data: group } = await supa.from('groups').select('*').eq('id', params.id).maybeSingle()
  if (!group) return apiErr('Group not found', 404)
  if (group.created_by !== auth.userId) return apiErr('Only group admin can invite', 403)
  if (group.cycle_status !== 'filling') return apiErr('Cannot add members once the cycle has started', 400)

  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { name, asWaitlist } = p.data

  let phone: string | null = null
  if (p.data.phone) {
    phone = normalizeAnyPhone(p.data.phone)
    if (!phone) return apiErr('Invalid phone number', 400)
  }

  if (!asWaitlist) {
    const { count: activeCount } = await supa.from('group_members')
      .select('id', { count: 'exact', head: true })
      .eq('group_id', params.id).eq('status', 'active').eq('waitlist', false)
    if ((activeCount ?? 0) >= group.max_members)
      return apiErr('Group is full — invite as waitlist instead', 400)
  }

  let invitedUserId: string | null = null
  if (phone) {
    const { data: existingUser } = await supa.from('users').select('id').eq('phone', phone).maybeSingle()
    if (existingUser) {
      invitedUserId = existingUser.id
      const { data: already } = await supa.from('group_members').select('id,status')
        .eq('group_id', params.id).eq('user_id', invitedUserId).maybeSingle()
      if (already) return apiErr('That person is already in this group', 400)
    }
    const { data: dupInvite } = await supa.from('group_invites').select('id')
      .eq('group_id', params.id).eq('phone', phone).eq('claimed', false).maybeSingle()
    if (dupInvite) return apiErr('That phone already has a pending invite to this group', 400)
  }

  const { error } = await supa.from('group_invites').insert({
    group_id: params.id, invited_by: auth.userId,
    phone, name, is_premium: false, as_waitlist: asWaitlist,
  })
  if (error) return apiErr('Failed to create invite', 500)

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '')
  const joinUrl = `${appUrl}/join/${group.invite_code}`

  if (invitedUserId) {
    await supa.from('notifications').insert({
      user_id: invitedUserId, type: 'system', title: '🤝 Group Invitation',
      body: `You've been invited ${asWaitlist ? 'to the waitlist of' : 'to join'} "${group.name}". Open the invite to accept — you are not a member until you do.`,
      action_url: `/join/${group.invite_code}`,
    })
  } else if (phone) {
    if (await rateLimit(`invite-sms:${auth.userId}`, 20, 60 * 60 * 1000, { failClosed: true })) {
      AfricasTalking.sendSms(
        phone,
        `Hi ${name.split(' ')[0]}, you've been invited to "${group.name}" Susu group. Join here: ${joinUrl}`,
      ).catch(err => console.error('[invite SMS]', err))
    }
  }

  await supa.from('group_logs').insert({
    group_id: group.id, user_id: auth.userId, type: 'info',
    text: `${name} invited${asWaitlist ? ' (waitlist)' : ''}. Invite pending acceptance.`,
  })
  return apiOk({
    invited: true, pending: true,
    message: invitedUserId
      ? 'Invite sent in-app. They become a member when they accept.'
      : 'Invite created. They become a member when they sign up and accept.',
  })
}
