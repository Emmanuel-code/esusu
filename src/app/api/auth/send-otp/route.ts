import { NextRequest } from 'next/server'
import { randomInt } from 'crypto'
import { z } from 'zod'
import { apiOk, apiErr, rateLimit, clientIp } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'
import { AfricasTalking } from '@/lib/services'
import { normalizePhone } from '@/lib/phone'
import { invalidateOtps } from '@/lib/otp'
import bcrypt from 'bcryptjs'

const schema = z.object({ phone: z.string().min(7).max(20), countryCode: z.string().regex(/^\+\d{1,4}$/) })

export async function POST(req: NextRequest) {
  if (process.env.NEXT_PUBLIC_PHONE_AUTH_MAINTENANCE === 'true') {
    return apiErr('Phone verification is currently under maintenance. Please use Email Signup/Login instead.', 503)
  }
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr('Valid phone and country code required', 400)
  const full = normalizePhone(p.data.countryCode, p.data.phone)
  if (!full) return apiErr('Invalid phone number for that country code', 400)

  const ip = clientIp(req)
  if (!(await rateLimit(`otp:phone:${full}`, 5, 60 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many requests. Try again in an hour.', 429)
  if (!(await rateLimit(`otp:ip:${ip}`, 20, 60 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many requests. Try again in an hour.', 429)

  const supa = createServiceSupabase()
  const otp = randomInt(100000, 1000000).toString()
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()

  await invalidateOtps(supa, full) // only the newest code can ever work
  const hashedOtp = await bcrypt.hash(otp, await bcrypt.genSalt(10))
  const { error: dbError } = await supa.from('otp_tokens').insert({
    phone: full, token_hash: hashedOtp, expires_at: expiresAt, attempts: 0,
  })
  if (dbError) {
    console.error('[OTP] DB error:', dbError)
    return apiErr('Failed to generate code', 500)
  }

  try {
    await AfricasTalking.sendSms(full, `Your Susu verification code is: ${otp}. It expires in 10 minutes.`)
  } catch (err) {
    console.error('[OTP] AT error:', err)
    await invalidateOtps(supa, full)
    return apiErr('Failed to send SMS', 503)
  }

  return apiOk({ sent: true, phone: full })
}
