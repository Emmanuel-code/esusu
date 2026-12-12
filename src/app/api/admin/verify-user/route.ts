import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAdmin } from '@/lib/api-helpers'

const schema = z.object({
  userId: z.string().uuid(),
  status: z.enum(['verified', 'rejected']),
  note: z.string().max(300).optional(),
})

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req)
  if (auth.ok === false) return auth.response
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr('User ID and status (verified/rejected) required', 400)
  const { userId, status, note } = p.data
  const supa = auth.supabase

  const { data: target } = await supa.from('users').select('id,verification_status')
    .eq('id', userId).maybeSingle()
  if (!target) return apiErr('User not found', 404)

  const { error: updateError } = await supa.from('users').update({
    verification_status: status, updated_at: new Date().toISOString(),
  }).eq('id', userId)
  if (updateError) return apiErr('Failed to update user status', 500)

  await supa.from('notifications').insert({
    user_id: userId, type: 'system',
    title: status === 'verified' ? 'Account Verified! ✅' : 'Verification Rejected ❌',
    body: status === 'verified'
      ? 'Your account has been successfully verified. You now have full access to all features.'
      : `Your verification was rejected. Reason: ${note || 'Document not clear.'}`,
  })
  if (status === 'verified') await supa.rpc('recalculate_trust_score', { p_user_id: userId })
  return apiOk({ success: true, status })
}
