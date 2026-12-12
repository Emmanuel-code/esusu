import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, toCamel } from '@/lib/api-helpers'
import { normalizeAnyPhone } from '@/lib/phone'

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const { data, error } = await auth.supabase.from('users').select('*').eq('id', auth.userId).maybeSingle()
  if (error || !data) return apiErr('Profile not found', 404)
  return apiOk(toCamel(data))
}

// Whitelist only. Privileged fields (is_admin, is_premium, trust_score,
// verification_status, …) can never be set through this route — zod
// strips unknown keys and we only copy the fields below.
const schema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  avatarUrl: z.string().url().max(500).optional(),
  phone: z.string().max(24).optional(),
  countryCode: z.string().regex(/^\+\d{1,4}$/).optional(),
})

async function updateProfile(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)

  const updates: Record<string, unknown> = {}
  if (p.data.name) updates.name = p.data.name
  if (p.data.avatarUrl) updates.avatar_url = p.data.avatarUrl

  if (p.data.phone !== undefined) {
    const { data: current } = await auth.supabase.from('users')
      .select('phone').eq('id', auth.userId).maybeSingle()
    const normalized = normalizeAnyPhone(p.data.phone, p.data.countryCode ?? '+233')
    if (!normalized || normalized !== current?.phone) {
      return apiErr(
        'Phone number cannot be changed directly. Request an OTP for the new number (POST /api/auth/send-otp) and confirm it via POST /api/auth/link-phone.',
        400)
    }
    // Same number: no-op.
  }

  if (!Object.keys(updates).length) return apiErr('No fields to update', 400)
  updates.updated_at = new Date().toISOString()
  const { data, error } = await auth.supabase.from('users')
    .update(updates).eq('id', auth.userId).select().single()
  if (error || !data) return apiErr('Failed to update profile', 500)
  return apiOk(toCamel(data))
}

export const PATCH = updateProfile
export const PUT = updateProfile
