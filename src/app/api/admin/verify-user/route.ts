import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAdmin } from '@/lib/api-helpers'
import { audit, flagFraud } from '@/lib/failsafe-server'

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

  if (userId === auth.userId) return apiErr('Admins cannot verify themselves', 403)
  const { data: target } = await supa.from('users')
    .select('id,verification_status,id_number_hash,id_document_url,id_document_type')
    .eq('id', userId).maybeSingle()
  if (!target) return apiErr('User not found', 404)
  if (target.verification_status !== 'pending')
    return apiErr(`User is not pending verification (status: ${target.verification_status})`, 409)
  if (!target.id_document_url)
    return apiErr('User has not submitted an ID document; nothing to verify', 400)

  if (status === 'verified') {
    if (!target.id_number_hash)
      return apiErr('User has not submitted an ID number; cannot verify (duplicate-account check)', 400)
    const { data: dupe } = await supa.from('users').select('id')
      .eq('id_number_hash', target.id_number_hash).neq('id', userId)
      .eq('verification_status', 'verified').maybeSingle()
    if (dupe) {
      await flagFraud(supa, 'duplicate_id_verified', 'Second account attempted verification with an already-verified ID.',
        { userId, sourceKey: `dup-id-verified:${userId}` })
      return apiErr('This ID is already verified on another account. Second account cannot collect.', 409)
    }
  }
  const { data: claimed, error: updateError } = await supa.from('users').update({
    verification_status: status, updated_at: new Date().toISOString(),
  }).eq('id', userId).eq('verification_status', 'pending').select('id').maybeSingle()
  if (updateError) return apiErr('Failed to update user status', 500)
  if (!claimed) return apiErr('Verification status changed by another request', 409)

  await supa.from('notifications').insert({
    user_id: userId, type: 'system',
    title: status === 'verified' ? 'Account Verified! ✅' : 'Verification Rejected ❌',
    body: status === 'verified'
      ? 'Your account has been successfully verified. You now have full access to all features.'
      : `Your verification was rejected. Reason: ${note || 'Document not clear.'}`,
  })
  await audit(supa, auth.userId, `verify_user_${status}`, {
    targetType: 'user', targetId: userId, reason: note,
  })
  if (status === 'verified') await supa.rpc('recalculate_trust_score', { p_user_id: userId })
  return apiOk({ success: true, status })
}
