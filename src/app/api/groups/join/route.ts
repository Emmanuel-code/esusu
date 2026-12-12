import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, rateLimit, clientIp, isPremiumActive } from '@/lib/api-helpers'
import { presentGroup, GROUP_SELECT, nextFreePosition } from '@/lib/groups'

const schema = z.object({ inviteCode: z.string().trim().min(4).max(32) })

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  if (!(await rateLimit(`join:${auth.userId}:${clientIp(req)}`, 10, 60 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many join attempts. Try again later.', 429)

  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr('Invite code required', 400)
  const supa = auth.supabase

  const { data: group } = await supa.from('groups').select('*')
    .eq('invite_code', p.data.inviteCode.toUpperCase()).maybeSingle()
  if (!group) return apiErr('Invalid invite code', 404)
  if (group.cycle_status !== 'filling')
    return apiErr('This group is no longer accepting members', 400)

  const { data: existing } = await supa.from('group_members').select('*')
    .eq('group_id', group.id).eq('user_id', auth.userId).maybeSingle()
  if (existing) {
    if (existing.status === 'active' && !existing.waitlist) return apiErr('You are already in this group', 400)
    if (existing.status === 'waitlist') return apiErr('You are already on the waitlist for this group', 400)
    return apiErr('You previously left this group and cannot rejoin with an invite code', 400)
  }

  const { data: me } = await supa.from('users')
    .select('phone,is_premium,premium_expires_at').eq('id', auth.userId).maybeSingle()

  // A pending invite for this phone may reserve a waitlist spot.
  let pendingInvite: any = null
  if (me?.phone) {
    const { data } = await supa.from('group_invites').select('*')
      .eq('group_id', group.id).eq('phone', me.phone).eq('claimed', false)
      .order('created_at', { ascending: true }).limit(1).maybeSingle()
    pendingInvite = data
  }
  const asWaitlist = pendingInvite?.as_waitlist === true

  const position = asWaitlist ? null : await nextFreePosition(supa, group.id, group.max_members)
  if (!asWaitlist && position === null) return apiErr('Group is full', 400)

  const { data: member, error } = await supa.from('group_members').insert({
    group_id: group.id, user_id: auth.userId,
    position: asWaitlist ? group.max_members + 100 : position,
    status: asWaitlist ? 'waitlist' : 'active',
    waitlist: asWaitlist,
    collateral_paid: Number(group.collateral) === 0,
    is_premium: isPremiumActive(me),
  }).select().single()
  if (error || !member) return apiErr('Failed to join group', 500)

  if (pendingInvite) {
    await supa.from('group_invites').update({ claimed: true }).eq('id', pendingInvite.id)
  }
  await supa.from('group_logs').insert({
    group_id: group.id, user_id: auth.userId, type: asWaitlist ? 'waitlist' : 'join',
    text: asWaitlist
      ? 'New member joined the waitlist via invite.'
      : `New member joined via invite code.${Number(group.collateral) > 0 ? ` Collateral GHS ${Number(group.collateral).toFixed(2)} required.` : ''}`,
  })
  if (!asWaitlist) await supa.rpc('maybe_start_group', { p_group_id: group.id })

  const { data: full } = await supa.from('groups').select(GROUP_SELECT).eq('id', group.id).maybeSingle()
  return apiOk({ joined: true, waitlist: asWaitlist, group: full ? presentGroup(full, auth.userId) : null })
}
