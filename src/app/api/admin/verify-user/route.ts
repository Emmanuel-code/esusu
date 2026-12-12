import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'

const schema = z.object({
  userId: z.string().uuid(),
  status: z.enum(['verified', 'rejected']),
  note: z.string().optional()
})

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
 
  // Ensure high-level admin check
  const { data: adminUser } = await auth.supabase.from('users').select('is_admin').eq('id', auth.userId).single()
  if (!adminUser?.is_admin) {
    return apiErr('Unauthorized: Admin access required', 403)
  }

  const body = await req.json().catch(() => ({}))
  const p = schema.safeParse(body)
  if (!p.success) return apiErr('User ID and status (verified/rejected) required', 400)

  const { userId, status, note } = p.data
  const supa = createServiceSupabase()

  // Update user status
  const { error: updateError } = await supa.from('users').update({
    verification_status: status,
    updated_at: new Date().toISOString()
  }).eq('id', userId)

  if (updateError) {
    return apiErr('Failed to update user status', 500)
  }

  // Send a system notification to the user
  await supa.from('notifications').insert({
    user_id: userId,
    type: 'system',
    title: status === 'verified' ? 'Account Verified! ✅' : 'Verification Rejected ❌',
    body: status === 'verified' 
      ? 'Your account has been successfully verified. You now have full access to all features.' 
      : `Your verification was rejected. Reason: ${note || 'Document not clear.'}`,
  })

  // If verified, give a small trust score boost
  if (status === 'verified') {
    await supa.rpc('recalculate_trust_score', { p_user_id: userId })
  }

  return apiOk({ success: true, status })
}
