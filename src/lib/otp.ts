import bcrypt from 'bcryptjs'
import type { SupabaseClient } from '@supabase/supabase-js'

export const OTP_MAX_ATTEMPTS = 5

export type OtpResult = { ok: true } | { ok: false; status: number; message: string }

/**
 * Verify a 6-digit OTP against the latest unused, unexpired token for
 * the phone. Wrong guesses increment attempts; at 5 the token locks.
 * On success every outstanding token for the phone is invalidated.
 */
export async function verifyOtpCode(supa: SupabaseClient, phone: string, code: string): Promise<OtpResult> {
  const { data: token, error } = await supa
    .from('otp_tokens')
    .select('*')
    .eq('phone', phone)
    .eq('used', false)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error || !token) return { ok: false, status: 401, message: 'Invalid or expired code' }
  if ((token.attempts ?? 0) >= OTP_MAX_ATTEMPTS) {
    await supa.from('otp_tokens').update({ used: true }).eq('id', token.id)
    return { ok: false, status: 429, message: 'Too many wrong attempts. Request a new code.' }
  }

  const match = await bcrypt.compare(code, token.token_hash)
  if (!match) {
    const attempts = (token.attempts ?? 0) + 1
    await supa.from('otp_tokens')
      .update({ attempts, used: attempts >= OTP_MAX_ATTEMPTS })
      .eq('id', token.id).eq('used', false)
    return attempts >= OTP_MAX_ATTEMPTS
      ? { ok: false, status: 429, message: 'Too many wrong attempts. Request a new code.' }
      : { ok: false, status: 401, message: 'Invalid code' }
  }

  // Success: burn this and every other outstanding code for the phone.
  await supa.from('otp_tokens').update({ used: true }).eq('phone', phone).eq('used', false)
  return { ok: true }
}

/** Invalidate outstanding OTPs before issuing a fresh one. */
export async function invalidateOtps(supa: SupabaseClient, phone: string): Promise<void> {
  await supa.from('otp_tokens').update({ used: true }).eq('phone', phone).eq('used', false)
}

/** Page through ALL Supabase Auth users (listUsers defaults to page 1). */
async function findAuthUser(supa: SupabaseClient, match: (u: any) => boolean): Promise<any | null> {
  const perPage = 1000
  for (let page = 1; page <= 100; page++) {
    const { data, error } = await supa.auth.admin.listUsers({ page, perPage })
    if (error || !data?.users?.length) return null
    const found = data.users.find(match)
    if (found) return found
    if (data.users.length < perPage) return null
  }
  return null
}

export function findAuthUserByPhone(supa: SupabaseClient, phone: string) {
  const digits = phone.replace(/\D/g, '')
  // ONLY the auth-verified phone. user_metadata is attacker-controlled
  // (pre-hijacking: plant a victim's phone, victim OTP lands in the
  // attacker's account) and must never match.
  return findAuthUser(supa, u =>
    u.phone && u.phone.replace(/\D/g, '') === digits && u.phone_confirmed_at)
}

export function findAuthUserByEmail(supa: SupabaseClient, email: string) {
  const target = email.trim().toLowerCase()
  return findAuthUser(supa, u => u.email?.toLowerCase() === target)
}
