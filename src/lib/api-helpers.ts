import { NextRequest, NextResponse } from 'next/server'
import { createServiceSupabase } from '@/lib/supabase/service'
import type { SupabaseClient } from '@supabase/supabase-js'

export const apiOk = <T>(data: T, status = 200) =>
  NextResponse.json({ data, error: null, status }, { status })

export const apiErr = (message: string, status = 400) =>
  NextResponse.json({ data: null, error: message, status }, { status })

// ── Money / premium constants (server is source of truth) ──
export const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100
export const PREMIUM_PRICES = { monthly: 49, yearly: 399 } as const
export type PremiumPlan = keyof typeof PREMIUM_PRICES

export function isPremiumActive(u: { is_premium?: boolean | null; premium_expires_at?: string | null } | null | undefined): boolean {
  if (!u?.is_premium) return false
  if (u.premium_expires_at && new Date(u.premium_expires_at).getTime() <= Date.now()) return false
  return true
}

export function clientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0].trim() || 'unknown'
  return req.headers.get('x-real-ip')?.trim() || 'unknown'
}

/** Constant-time string compare (length mismatch still scans). */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length)
  let diff = a.length ^ b.length
  for (let i = 0; i < len; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}

// ── App JWT (HS256, WebCrypto so this module stays client-safe) ──
// Issued by login/signup/verify-otp; Supabase tokens are also accepted.
const b64urlEncode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const b64urlDecode = (s: string): Uint8Array | null => {
  try {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)
    return Uint8Array.from(atob(b64), c => c.charCodeAt(0))
  } catch { return null }
}

function jwtSecret(): string | null {
  const s = process.env.JWT_SECRET
  return s && s.length >= 32 ? s : null
}

async function hmacKey(secret: string) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

export async function signAppJwt(payload: Record<string, unknown>): Promise<string> {
  const secret = jwtSecret()
  if (!secret) throw new Error('JWT_SECRET missing or shorter than 32 characters')
  // tv = users.token_version at issue time. Bumping token_version
  // (e.g. phone re-link) revokes every previously issued app JWT.
  // Callers don't pass tv, so look it up; any failure (column not
  // migrated yet, profile race) falls back to 0, which requireAuth
  // also treats as the pre-migration default — never block login.
  let tv = typeof payload.tv === 'number' ? payload.tv : 0
  if (typeof payload.tv !== 'number' && typeof payload.sub === 'string') {
    try {
      const { data } = await createServiceSupabase()
        .from('users').select('token_version').eq('id', payload.sub).maybeSingle()
      if (typeof data?.token_version === 'number') tv = data.token_version
    } catch { /* keep 0 */ }
  }
  const now = Math.floor(Date.now() / 1000)
  const header = b64urlEncode(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify({
    ...payload, tv, aud: 'authenticated', role: 'authenticated', iat: now, exp: now + 60 * 60 * 24 * 7, // 7 days
  })))
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(`${header}.${body}`))
  return `${header}.${body}.${b64urlEncode(new Uint8Array(sig))}`
}

export async function verifyAppJwt(token: string): Promise<{ sub: string; tv: number } | null> {
  const secret = jwtSecret()
  if (!secret) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [headerB64, bodyB64, sigB64] = parts
  const headerBytes = b64urlDecode(headerB64)
  const bodyBytes = b64urlDecode(bodyB64)
  const sigBytes = b64urlDecode(sigB64)
  if (!headerBytes || !bodyBytes || !sigBytes) return null
  try {
    const header = JSON.parse(new TextDecoder().decode(headerBytes))
    if (header.alg !== 'HS256') return null // algorithm pinned
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sigBytes as BufferSource,
      new TextEncoder().encode(`${headerB64}.${bodyB64}`))
    if (!ok) return null
    const payload = JSON.parse(new TextDecoder().decode(bodyBytes))
    if (typeof payload.sub !== 'string' || !payload.sub) return null
    if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000)) return null
    // Backward compat: JWTs issued before token_version existed
    // have no tv claim and count as version 0.
    return { sub: payload.sub, tv: typeof payload.tv === 'number' ? payload.tv : 0 }
  } catch { return null }
}

// ── Auth guard ────────────────────────────────────────────
export type AuthCtx =
  | { ok: true; userId: string; supabase: SupabaseClient }
  | { ok: false; response: NextResponse }

export async function requireAuth(req: NextRequest): Promise<AuthCtx> {
  const header = req.headers.get('authorization') ?? ''
  if (!header.startsWith('Bearer ')) return { ok: false, response: apiErr('Unauthorized', 401) }
  const tok = header.slice(7).trim()
  if (!tok) return { ok: false, response: apiErr('Unauthorized', 401) }
  const supabase = createServiceSupabase()

  // 1. App JWT (login/signup/verify-otp). Profile must still exist.
  const app = await verifyAppJwt(tok)
  if (app) {
    // Pre-011 databases have no token_version column and a named
    // select would error for everyone; fall back to id-only then.
    let { data: profile } = await supabase.from('users')
      .select('id, token_version').eq('id', app.sub).maybeSingle()
    if (!profile) {
      const retry = await supabase.from('users').select('id').eq('id', app.sub).maybeSingle()
      profile = retry.data ? { ...retry.data, token_version: 0 } : null
    }
    if (!profile) return { ok: false, response: apiErr('Invalid or expired token', 401) }
    const currentTv = typeof profile.token_version === 'number' ? profile.token_version : 0
    if (app.tv !== currentTv)
      return { ok: false, response: apiErr('Session revoked. Please sign in again.', 401) }
    return { ok: true, userId: app.sub, supabase }
  }

  // 2. Supabase Auth token (Google OAuth etc.)
  try {
    const { data: { user }, error } = await supabase.auth.getUser(tok)
    if (error || !user) return { ok: false, response: apiErr('Invalid or expired token', 401) }
    // An unconfirmed email proves nothing about owning that email;
    // never let such a token act as the account (pre-hijacking).
    // Phone-only / OAuth users have no email or a confirmed one.
    if (user.email && !user.email_confirmed_at)
      return { ok: false, response: apiErr('Verify your email first: tap the confirmation link we sent, then sign in.', 403) }
    return { ok: true, userId: user.id, supabase }
  } catch {
    return { ok: false, response: apiErr('Auth service error', 401) }
  }
}

export async function requireAdmin(req: NextRequest): Promise<AuthCtx> {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth
  const { data } = await auth.supabase.from('users').select('is_admin').eq('id', auth.userId).maybeSingle()
  if (!data?.is_admin) return { ok: false, response: apiErr('Unauthorized: Admin access required', 403) }
  return auth
}

// ── Distributed Rate Limiter (Supabase backed) ────────────
// failClosed: on DB/RPC error deny instead of allow. Use for auth,
// payment and AI keys where an outage must not open the floodgates.
export async function rateLimit(
  key: string, max: number, windowMs: number,
  opts?: { failClosed?: boolean },
): Promise<boolean> {
  const supabase = createServiceSupabase()
  try {
    const { data: allowed, error } = await supabase.rpc('increment_rate_limit', {
      p_key: key,
      p_max: max,
      p_window_ms: windowMs,
    })
    if (error) {
      console.error('[RateLimitError]', error)
      return !opts?.failClosed
    }
    return allowed as boolean
  } catch (e) {
    console.error('[RateLimitException]', e)
    return !opts?.failClosed
  }
}

// ── snake_case → camelCase ────────────────────────────────
export function toCamel(obj: unknown): unknown {
  if (typeof obj !== 'object' || obj === null) return obj
  if (Array.isArray(obj)) return obj.map(toCamel)
  return Object.entries(obj as Record<string, unknown>).reduce((acc: Record<string, unknown>, [k, v]) => {
    acc[k.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase())] = typeof v === 'object' ? toCamel(v) : v
    return acc
  }, {})
}

// ── Reference generator (crypto-random suffix) ────────────
export const genRef = (prefix = 'SUU') => {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  const rand = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('').toUpperCase()
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`
}

// ── Enrich group with round contribution data per member ──
export function enrichGroup(group: Record<string, unknown>, _userId: string): Record<string, unknown> {
  const g = group as any
  if (!g?.members) return g
  const currentRoundObj = g.rounds?.find((r: any) => r.roundNumber === g.currentRound)
  return {
    ...g,
    members: g.members.map((m: any) => {
      const contrib = (currentRoundObj?.contributions ?? currentRoundObj?.roundContributions)?.find((c: any) => c.memberId === m.id)
      const withdrawals = g.rounds?.flatMap((r: any) =>
        (r.earlyWithdrawals ?? []).filter((w: any) => w.memberId === m.id)) ?? []
      return { ...m, paidThisRound: contrib ? Number(contrib.amountPaid) : 0, isExempt: contrib?.isExempt ?? false, withdrawals }
    }),
  }
}
