import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, rateLimit, clientIp, signAppJwt, toCamel } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'
import { normalizePhone } from '@/lib/phone'
import { verifyOtpCode, findAuthUserByPhone } from '@/lib/otp'

const schema = z.object({ phone: z.string().min(7).max(20), countryCode: z.string().regex(/^\+\d{1,4}$/), code: z.string().regex(/^\d{6}$/) })

export async function POST(req: NextRequest) {
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr('phone, countryCode and 6-digit code required', 400)
  const { countryCode, code } = p.data
  const full = normalizePhone(countryCode, p.data.phone)
  if (!full) return apiErr('Invalid phone number for that country code', 400)

  const ip = clientIp(req)
  if (!(await rateLimit(`verify:phone:${full}`, 10, 15 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many attempts. Request a new code.', 429)
  if (!(await rateLimit(`verify:ip:${ip}`, 30, 15 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many attempts. Request a new code.', 429)

  const supa = createServiceSupabase()
  const otp = await verifyOtpCode(supa, full, code)
  if (otp.ok === false) return apiErr(otp.message, otp.status)

  let authUser = await findAuthUserByPhone(supa, full)
  if (!authUser) {
    const { data: { user: newUser }, error: createError } = await supa.auth.admin.createUser({
      phone: full, phone_confirm: true, user_metadata: { phone: full },
    })
    if (createError || !newUser) return apiErr(createError?.message ?? 'Failed to create system account', 500)
    authUser = newUser
  }

  let { data: profile } = await supa.from('users').select('*').eq('id', authUser.id).maybeSingle()
  if (!profile) {
    // Trigger may lag or not exist; create the profile ourselves.
    const { data: created } = await supa.from('users')
      .insert({ id: authUser.id, phone: full, country_code: countryCode, trust_score: 50 })
      .select().maybeSingle()
    profile = created
    if (!profile) {
      const retry = await supa.from('users').select('*').eq('id', authUser.id).maybeSingle()
      profile = retry.data
    }
  }
  if (!profile) return apiErr('User profile not found. Please try again in a moment.', 500)

  await supa.from('users')
    .update({ last_seen_at: new Date().toISOString(), ...(profile.phone ? {} : { phone: full, country_code: countryCode }) })
    .eq('id', profile.id)

  let accessToken: string
  try {
    accessToken = await signAppJwt({ sub: authUser.id, email: authUser.email || '', phone: full })
  } catch {
    return apiErr('System error: JWT configuration missing', 500)
  }
  return apiOk({ user: toCamel(profile), accessToken })
}
