import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth, toCamel } from '@/lib/api-helpers'

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  // Ensure high-level admin check
  const { data: adminUser } = await auth.supabase.from('users').select('is_admin').eq('id', auth.userId).single()
  if (!adminUser?.is_admin) {
    return apiErr('Unauthorized: Admin access required', 403)
  }
 
  // Fetch users with pending status
  const { data: users, error } = await auth.supabase
    .from('users')
    .select('*')
    .eq('verification_status', 'pending')
    .order('created_at', { ascending: true })

  if (error) {
    return apiErr('Failed to fetch pending verifications', 500)
  }

  return apiOk(users.map(u => toCamel(u)))
}
