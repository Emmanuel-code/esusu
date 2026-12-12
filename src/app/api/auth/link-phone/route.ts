import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, rateLimit, clientIp, toCamel } from '@/lib/api-helpers'
import { normalizePhone } from '@/lib/phone'
import { verifyOtpCode } from '@/lib/otp'

const schema = z.object({ phone: z.string().min(7).max(20), countryCode: z.string().regex(/^\+\d{1,4}$/), code: z.string().regex(/^\d{6}$/) })

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr('Invalid data', 400)
  const full = normalizePhone(p.data.countryCode, p.data.phone)
  if (!full) return apiErr('Invalid phone number for that country code', 400)

  if (!(await rateLimit(`link-phone:${auth.userId}:${clientIp(req)}`, 10, 15 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many attempts. Request a new code.', 429)

  const supa = auth.supabase
  const { data: clash } = await supa.from('users').select('id').eq('phone', full).neq('id', auth.userId).maybeSingle()
  if (clash) return apiErr('This phone number is already linked to another account', 400)

  const otp = await verifyOtpCode(supa, full, p.data.code)
  if (otp.ok === false) return apiErr(otp.message, otp.status)

  const { data: profile, error: updateError } = await supa.from('users')
    .update({ phone: full, country_code: p.data.countryCode })
    .eq('id', auth.userId).select().single()
  if (updateError) {
    if (updateError.code === '23505') return apiErr('This phone number is already linked to another account', 400)
    return apiErr('Failed to link phone number', 500)
  }

  await supa.auth.admin.updateUserById(auth.userId, { phone: full, user_metadata: { phone: full } })
    .catch(() => null) // profile row is the source of truth

  return apiOk({ user: toCamel(profile) })
}
