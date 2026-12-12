import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, toCamel } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'
import bcrypt from 'bcryptjs'

const schema = z.object({ phone: z.string().min(7), countryCode: z.string(), code: z.string().length(6) })

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const { userId } = auth
  
  const body = await req.json().catch(() => null)
  const p = schema.safeParse(body)
  if (!p.success) return apiErr('Invalid data', 400)
  
  const { phone, countryCode, code } = p.data
  const digits = phone.replace(/\D/g, '')
  const full = `${countryCode}${digits.startsWith('0') ? digits.slice(1) : digits}`

  const supa = createServiceSupabase()

  // 1. Verify OTP
  const { data: potentialTokens } = await supa
    .from('otp_tokens')
    .select('*')
    .eq('phone', full)
    .eq('used', false)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(3)

  if (!potentialTokens || potentialTokens.length === 0) return apiErr('Invalid or expired code', 401)

  let validToken = null
  for (const token of potentialTokens) {
    if (await bcrypt.compare(code, token.token_hash)) { validToken = token; break }
  }
  if (!validToken) return apiErr('Invalid code', 401)

  // 2. Mark token as used
  await supa.from('otp_tokens').update({ used: true }).eq('id', validToken.id)

  // 3. Update User Profile
  const { data: profile, error: updateError } = await supa.from('users')
    .update({ phone: full, country_code: countryCode })
    .eq('id', userId)
    .select()
    .single()

  if (updateError) {
    if (updateError.code === '23505') return apiErr('This phone number is already linked to another account', 400)
    return apiErr('Failed to link phone number', 500)
  }

  // 4. Update Supabase Auth metadata
  await supa.auth.admin.updateUserById(userId, {
    phone: full, // Try to set it as the primary phone
    user_metadata: { phone: full }
  })

  return apiOk({ user: toCamel(profile) })
}
