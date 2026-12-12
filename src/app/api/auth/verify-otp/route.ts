import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, rateLimit, toCamel } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'
import { AfricasTalking } from '@/lib/services'
import bcrypt from 'bcryptjs'

import jwt from 'jsonwebtoken'

const schema = z.object({ phone: z.string().min(7), countryCode: z.string(), code: z.string().length(6) })

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const p = schema.safeParse(body)
  if (!p.success) return apiErr('phone, countryCode and 6-digit code required', 400)
  const { phone, countryCode, code } = p.data
  const digits = phone.replace(/\D/g, '')
  const full = `${countryCode}${digits.startsWith('0') ? digits.slice(1) : digits}`

  if (!(await rateLimit(`verify:${full}`, 10, 15 * 60 * 1000))) return apiErr('Too many attempts. Request a new code.', 429)

  const supa = createServiceSupabase()

  // 1. Verify OTP from our tokens table (fetch potential tokens since they are hashed)
  const { data: potentialTokens, error: tokenError } = await supa
    .from('otp_tokens')
    .select('*')
    .eq('phone', full)
    .eq('used', false)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(3) // Fetch the latest 3 in case they requested multiple

  if (tokenError || !potentialTokens || potentialTokens.length === 0) {
    return apiErr('Invalid or expired code', 401)
  }

  // Find the token that matches the bcrypt hash
  let validToken = null
  for (const token of potentialTokens) {
    if (await bcrypt.compare(code, token.token_hash)) {
      validToken = token
      break
    }
  }

  if (!validToken) {
    return apiErr('Invalid code', 401)
  }

  // 2. Mark token as used
  await supa.from('otp_tokens').update({ used: true }).eq('id', validToken.id)

  // 3. Get or Create user in Supabase Auth via Admin API
  let authUser: any
  const { data: { users }, error: listError } = (await supa.auth.admin.listUsers()) as any
  authUser = users?.find((u: any) => u.phone === full || (u.user_metadata && u.user_metadata.phone === full))

  if (!authUser) {
    // Create new user if not found
    const { data: { user: newUser }, error: createError } = await supa.auth.admin.createUser({
      phone: full,
      phone_confirm: true,
      user_metadata: { phone: full }
    })
    if (createError || !newUser) return apiErr(createError?.message ?? 'Failed to create system account', 500)
    authUser = newUser
  }

  const user = authUser

  // Ensure user exists in our 'users' table (fetching with a small retry or wait)
  let { data: profile } = await supa.from('users').select('*').eq('id', user.id).maybeSingle()

  if (!profile) {
    // Fallback: If for some reason the trigger hasn't finished, wait 500ms and retry
    await new Promise(r => setTimeout(r, 500))
    const { data: retry } = await supa.from('users').select('*').eq('id', user.id).maybeSingle()
    profile = retry
  }

  if (!profile) {
    return apiErr('User profile not found. Please try again in a moment.', 500)
  }

  await supa.from('users').update({ last_seen_at: new Date().toISOString() }).eq('id', profile.id)

  // 4. Manual Session Creation (replacing invalid createSession)
  const secret = process.env.JWT_SECRET
  if (!secret) return apiErr('System error: JWT configuration missing', 500)

  const payload = {
    aud: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + (60 * 60 * 24 * 7), // 7 days
    sub: user.id,
    email: user.email || '',
    phone: full,
    role: 'authenticated',
    app_metadata: user.app_metadata || {},
    user_metadata: user.user_metadata || {},
  }

  const accessToken = jwt.sign(payload, secret)

  return apiOk({
    user: toCamel(profile),
    accessToken
  })
}

