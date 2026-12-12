import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, rateLimit, clientIp, signAppJwt, toCamel } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'

const schema = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(200) })

export async function POST(req: NextRequest) {
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const email = p.data.email.trim().toLowerCase()
  const { password } = p.data

  if (!(await rateLimit(`login:ip:${clientIp(req)}`, 20, 15 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many attempts. Try again later.', 429)
  if (!(await rateLimit(`login:email:${email}`, 10, 15 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many attempts. Try again later.', 429)

  const supa = createServiceSupabase()
  const { data: { user: authUser }, error: authError } = await supa.auth.signInWithPassword({ email, password })
  if (authError || !authUser) return apiErr('Invalid email or password', 401)
  if (!authUser.email_confirmed_at)
    return apiErr('Verify your email first: tap the confirmation link we sent, then sign in.', 403)

  let { data: profile } = await supa.from('users').select('*').eq('id', authUser.id).maybeSingle()
  if (!profile) {
    const { data: nu, error: nuError } = await supa.from('users')
      .insert({ id: authUser.id, email, name: authUser.user_metadata?.name || 'User', trust_score: 50 })
      .select().single()
    if (nuError) return apiErr('Failed to retrieve or create profile', 500)
    profile = nu
  }
  await supa.from('users').update({ last_seen_at: new Date().toISOString() }).eq('id', profile.id)

  let accessToken: string
  try {
    accessToken = await signAppJwt({ sub: authUser.id, email })
  } catch {
    return apiErr('System error: JWT configuration missing', 500)
  }
  return apiOk({ user: toCamel(profile), accessToken })
}
