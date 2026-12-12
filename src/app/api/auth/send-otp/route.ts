import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, rateLimit } from '@/lib/api-helpers'
import { createServiceSupabase } from '@/lib/supabase/service'
import { TwilioVerify, AfricasTalking } from '@/lib/services'
import bcrypt from 'bcryptjs'

const schema = z.object({ phone: z.string().min(7), countryCode: z.string().regex(/^\+\d{1,4}$/) })

export async function POST(req: NextRequest) {
  if (process.env.NEXT_PUBLIC_PHONE_AUTH_MAINTENANCE === 'true') {
    return apiErr('Phone verification is currently under maintenance. Please use Email Signup/Login instead.', 503)
  }
  const body = await req.json().catch(() => null)
  const p = schema.safeParse(body)
  if (!p.success) return apiErr('Valid phone and country code required', 400)
  const { phone, countryCode } = p.data
  const digits = phone.replace(/\D/g, '')
  const full = `${countryCode}${digits.startsWith('0') ? digits.slice(1) : digits}`

  if (!(await rateLimit(`otp:${full}`, 5, 60 * 60 * 1000))) return apiErr('Too many requests. Try again in an hour.', 429)

  const supa = createServiceSupabase()

  // Generate a random 6-digit OTP
  const otp = Math.floor(100000 + Math.random() * 900000).toString()
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString() // 10 minutes

  // Store hashed OTP in database
  const salt = await bcrypt.genSalt(10)
  const hashedOtp = await bcrypt.hash(otp, salt)

  const { error: dbError } = await supa.from('otp_tokens').insert({
    phone: full,
    token_hash: hashedOtp, 
    expires_at: expiresAt
  })

  if (dbError) {
    console.error('[OTP] DB error:', dbError)
    return apiErr('Failed to generate code', 500)
  }

  // Send SMS via Africa's Talking
  try {
    await AfricasTalking.sendSms(full, `Your Susu verification code is: ${otp}. It expires in 10 minutes.`)
  } catch (err) {
    console.error('[OTP] AT error:', err)
    return apiErr('Failed to send SMS', 503)
  }


  return apiOk({ sent: true, phone: full })
}
