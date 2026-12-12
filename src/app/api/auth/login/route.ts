import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, toCamel } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'
import jwt from 'jsonwebtoken'

const schema = z.object({
  email: z.string().email(),
  password: z.string().min(6)
})
 
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const p = schema.safeParse(body)
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  
  const { email, password } = p.data
  const supa = createServiceSupabase()

  // 1. Authenticate with Supabase
  const { data: { user: authUser }, error: authError } = await supa.auth.signInWithPassword({
    email,
    password
  })

  if (authError || !authUser) {
    return apiErr(authError?.message ?? 'Invalid email or password', 401)
  }

  // 2. Fetch profile from public 'users' table
  let { data: profile, error: profileError } = await supa.from('users')
    .select('*')
    .eq('id', authUser.id)
    .maybeSingle()

  if (!profile) {
    // Edge case: Auth user exists but no profile. Create it.
    const { data: nu, error: nuError } = await supa.from('users')
      .insert({ id: authUser.id, email: email, name: authUser.user_metadata?.name || 'User', trust_score: 80 })
      .select().single()
    if (nuError) return apiErr('Failed to retrieve or create profile', 500)
    profile = nu
  }

  // Update last seen
  await supa.from('users').update({ last_seen_at: new Date().toISOString() }).eq('id', profile.id)

  // 3. Generate JWT (Consistent with verify-otp route)
  const secret = process.env.JWT_SECRET
  if (!secret) return apiErr('System error: JWT configuration missing', 500)

  const payload = {
    aud: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + (60 * 60 * 24 * 7), // 7 days
    sub: authUser.id,
    email: email,
    role: 'authenticated',
    app_metadata: authUser.app_metadata || {},
    user_metadata: authUser.user_metadata || {},
  }

  const accessToken = jwt.sign(payload, secret)

  return apiOk({
    user: toCamel(profile),
    accessToken
  })
}
