import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, rateLimit, clientIp } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'
import { findAuthUserByEmail } from '@/lib/otp'

const schema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(200),
  name: z.string().trim().min(2).max(80),
})

export async function POST(req: NextRequest) {
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const email = p.data.email.trim().toLowerCase()
  const { password, name } = p.data

  if (!(await rateLimit(`signup:ip:${clientIp(req)}`, 10, 60 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many signups. Try again later.', 429)

  const supa = createServiceSupabase()
  if (await findAuthUserByEmail(supa, email)) return apiErr('User with this email already exists', 400)
  const { data: existingProfile } = await supa.from('users').select('id').eq('email', email).maybeSingle()
  if (existingProfile) return apiErr('User with this email already exists', 400)

  const { data: { user: authUser }, error: createError } = await supa.auth.admin.createUser({
    email, password, email_confirm: false, user_metadata: { name },
  })
  if (createError || !authUser) return apiErr(createError?.message ?? 'Failed to create account', 500)

  // The handle_new_user trigger may already have created the profile.
  let { data: profile } = await supa.from('users').select('*').eq('id', authUser.id).maybeSingle()
  if (!profile) {
    const { data: created, error: profileError } = await supa.from('users')
      .insert({ id: authUser.id, email, name, trust_score: 50 })
      .select().maybeSingle()
    profile = created
    if (profileError || !profile) {
      const retry = await supa.from('users').select('*').eq('id', authUser.id).maybeSingle()
      profile = retry.data
    }
  }
  if (!profile) {
    await supa.auth.admin.deleteUser(authUser.id).catch(() => null)
    return apiErr('Failed to create user profile', 500)
  }
  if (!profile.name) {
    const { data: named } = await supa.from('users').update({ name }).eq('id', profile.id).select().single()
    if (named) profile = named
  }

  // No session until the email is verified: an unverified signup
  // must not become a usable (pre-hijacked) account. Supabase sends
  // the confirmation email (Auth email confirm must be ON).
  await supa.auth.resend({ type: 'signup', email }).catch(() => null)
  return apiOk({
    needsEmailVerification: true,
    message: 'Account created. Check your email and tap the confirmation link, then sign in.',
    user: { email, name },
  }, 201)
}
