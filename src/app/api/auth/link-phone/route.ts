import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, rateLimit, clientIp, toCamel, signAppJwt } from '@/lib/api-helpers'
import { normalizePhone } from '@/lib/phone'
import { verifyOtpCode } from '@/lib/otp'
import { Arkesel } from '@/lib/services'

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
  // Same per-phone bucket verify-otp uses: guessing codes against a
  // target number must burn the shared budget, not a fresh one here.
  if (!(await rateLimit(`verify:phone:${full}`, 10, 15 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many attempts. Request a new code.', 429)

  const supa = auth.supabase
  // Capture the OLD contact points before overwriting, so a hijack
  // via a stolen session still alerts the real owner (best effort).
  let { data: before } = await supa.from('users')
    .select('phone, email, token_version').eq('id', auth.userId).maybeSingle()
  if (!before) { // pre-011: no token_version column yet
    const retry = await supa.from('users')
      .select('phone, email').eq('id', auth.userId).maybeSingle()
    before = retry.data ? { ...retry.data, token_version: null } : null
  }
  const { data: clash } = await supa.from('users').select('id').eq('phone', full).neq('id', auth.userId).maybeSingle()
  if (clash) return apiErr('This phone number is already linked to another account', 400)

  const otp = await verifyOtpCode(supa, full, p.data.code)
  if (otp.ok === false) return apiErr(otp.message, otp.status)

  const { data: profile, error: updateError } = await supa.from('users')
    .update({ phone: full, country_code: p.data.countryCode })
    .eq('id', auth.userId)
    .select('id, name, email, phone, country_code, avatar_url, is_premium, premium_plan, premium_expires_at, verification_status, trust_score, total_contributed, total_collected, on_time_payments, total_payments, rounds_completed, streak, is_admin, last_seen_at, created_at, updated_at')
    .single()
  if (updateError) {
    if (updateError.code === '23505') return apiErr('This phone number is already linked to another account', 400)
    return apiErr('Failed to link phone number', 500)
  }

  // Revoke every app JWT issued before this change (including the
  // one that just authorized it): a stolen session must not survive
  // re-pointing the account at a new phone. The user signs in again
  // with the new number / email to get a fresh token.
  if (typeof before?.token_version === 'number') {
    const { error: bumpError } = await supa.from('users')
      .update({ token_version: before.token_version + 1 }).eq('id', auth.userId)
    if (bumpError) console.error('[link-phone] token_version bump failed', bumpError)
  }

  await supa.auth.admin.updateUserById(auth.userId, { phone: full, user_metadata: { phone: full } })
    .catch(() => null) // profile row is the source of truth

  // Best-effort alert to the OLD phone (SMS) and an in-app
  // notification (visible on next sign-in). Never block the link.
  // (No transactional email sender exists in the app yet, so the
  // old email cannot be alerted directly — add here when one lands.)
  const alert = `eSusu security: the phone number on your account was changed to one ending ${full.slice(-4)}. If this was not you, contact support immediately.`
  if (before?.phone && before.phone !== full && Arkesel.configured()) {
    await Arkesel.sendSms(before.phone, alert).catch(e =>
      console.error('[link-phone] old-phone SMS alert failed', e))
  }
  await supa.from('notifications').insert({
    user_id: auth.userId, type: 'system',
    title: 'Phone number changed', body: alert,
  }).then(() => null, () => null)

  // Prior tokens are revoked by the token_version bump; issue a
  // fresh one (signAppJwt reads the new version) so this device
  // stays signed in while every other session dies.
  const accessToken = await signAppJwt({ sub: auth.userId }).catch(() => null)
  return apiOk({ user: toCamel(profile), accessToken, sessionRevoked: typeof before?.token_version === 'number' })
}
