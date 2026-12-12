import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, rateLimit, clientIp, requireAuth } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'
import { audit, notify } from '@/lib/failsafe-server'

const schema = z.object({
  kind: z.enum(['support', 'dispute', 'death', 'incapacity', 'data', 'payment']).default('support'),
  contact: z.string().trim().min(5).max(120),
  subject: z.string().trim().min(3).max(160),
  body: z.string().trim().min(10).max(4000),
  groupId: z.string().uuid().optional(),
})

// Real support channel even when no support email is configured:
// cases land in support_cases for admin review. Death/incapacity/
// dispute cases freeze the group so automation cannot seize/charge
// while a family/dispute is reviewed.
export async function POST(req: NextRequest) {
  if (!(await rateLimit(`support:ip:${clientIp(req)}`, 5, 60 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many support cases. Try again later.', 429)
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const auth = await requireAuth(req).catch(() => null)
  const userId = auth && auth.ok ? auth.userId : null
  const supa = createServiceSupabase()
  const { data: row, error } = await supa.from('support_cases').insert({
    user_id: userId, group_id: p.data.groupId ?? null, kind: p.data.kind,
    contact: p.data.contact, subject: p.data.subject, body: p.data.body,
  }).select('id').single()
  if (error || !row) return apiErr('Failed to record support case. Please try again.', 500)

  let frozen = false
  if (p.data.groupId && ['death', 'incapacity', 'dispute'].includes(p.data.kind)) {
    const { data: group } = await supa.from('groups').select('created_by,name')
      .eq('id', p.data.groupId).maybeSingle()
    const { data: member } = userId
      ? await supa.from('group_members').select('id').eq('group_id', p.data.groupId).eq('user_id', userId).maybeSingle()
      : { data: null }
    if (group && (member || group.created_by === userId)) {
      await supa.from('groups').update({
        frozen: true,
        frozen_reason: `${p.data.kind} case under support review`,
      }).eq('id', p.data.groupId)
      frozen = true
      if (group.created_by !== userId)
        await notify(supa, group.created_by, 'system', 'Group frozen for review',
          `"${group.name}" was frozen by a ${p.data.kind} support case. Payouts and defaults are paused until support resolves it.`)
    }
  }
  await audit(supa, userId, 'support_case_created', {
    targetType: 'support_case', targetId: row.id, groupId: p.data.groupId,
    detail: { kind: p.data.kind, frozen },
  })
  return apiOk({ caseId: row.id, frozen,
    message: frozen
      ? 'Case recorded and the group is frozen while support reviews it. No payout or seizure will run meanwhile.'
      : 'Case recorded. Support will reply to the contact you gave.' }, 201)
}
