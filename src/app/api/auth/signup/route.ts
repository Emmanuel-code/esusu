import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, toCamel } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'
import jwt from 'jsonwebtoken'

const schema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(2)
})

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const p = schema.safeParse(body)
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  
  const { email, password, name } = p.data
  const supa = createServiceSupabase()

  // 1. Check if user already exists in auth
  const { data: { users }, error: listError } = (await supa.auth.admin.listUsers()) as any
  if (users?.some((u: any) => u.email === email)) {
    return apiErr('User with this email already exists', 400)
  }

  // 2. Create user in Supabase Auth
  const { data: { user: authUser }, error: createError } = await supa.auth.admin.createUser({
    email,
    password,
    email_confirm: true, // We auto-confirm for now to avoid friction, can change later
    user_metadata: { name }
  })

  if (createError || !authUser) {
    return apiErr(createError?.message ?? 'Failed to create account', 500)
  }

  // 3. Create profile in public 'users' table
  const { data: profile, error: profileError } = await supa.from('users')
    .insert({
      id: authUser.id,
      email: email,
      name: name,
      trust_score: 80,
      on_time_payments: 0,
      total_payments: 0,
      total_contributed: 0
    })
    .select()
    .single()

  if (profileError || !profile) {
    // Cleanup auth user on profile failure
    await supa.auth.admin.deleteUser(authUser.id)
    return apiErr('Failed to create user profile', 500)
  }

  // 4. Generate JWT (Consistent with verify-otp route)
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
