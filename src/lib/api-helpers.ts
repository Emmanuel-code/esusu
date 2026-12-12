import { NextRequest, NextResponse } from 'next/server'
import { createServiceSupabase } from '@/lib/supabase/service'
import type { SupabaseClient } from '@supabase/supabase-js'

export const apiOk = <T>(data: T, status = 200) =>
  NextResponse.json({ data, error: null, status }, { status })

export const apiErr = (message: string, status = 400) =>
  NextResponse.json({ data: null, error: message, status }, { status })

// ── Auth guard ────────────────────────────────────────────
export type AuthCtx =
  | { ok: true; userId: string; supabase: SupabaseClient }
  | { ok: false; response: NextResponse }

export async function requireAuth(req: NextRequest): Promise<AuthCtx> {
  const header = req.headers.get('authorization') ?? ''
  if (!header.startsWith('Bearer ')) return { ok: false, response: apiErr('Unauthorized', 401) }
  const tok = header.slice(7)
  const supabase = createServiceSupabase()

  try {
    const { data: { user }, error } = await supabase.auth.getUser(tok)
    if (error || !user) return { ok: false, response: apiErr('Invalid or expired token', 401) }
    return { ok: true, userId: user.id, supabase }
  } catch {
    return { ok: false, response: apiErr('Auth service error', 401) }
  }
}

// ── Distributed Rate Limiter (Supabase backed) ────────────
export async function rateLimit(key: string, max: number, windowMs: number): Promise<boolean> {
  const supabase = createServiceSupabase()
  try {
    const { data: allowed, error } = await supabase.rpc('increment_rate_limit', {
      p_key: key,
      p_max: max,
      p_window_ms: windowMs,
    })
    if (error) {
      console.error('[RateLimitError]', error)
      return true // Fail open on DB error
    }
    return allowed as boolean
  } catch (e) {
    console.error('[RateLimitException]', e)
    return true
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

// ── Reference generator ───────────────────────────────────
export const genRef = (prefix = 'SUU') =>
  `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`

// ── Enrich group with round contribution data per member ──
export function enrichGroup(group: Record<string, unknown>, _userId: string): Record<string, unknown> {
  const g = group as any
  if (!g?.members) return g
  const currentRoundObj = g.rounds?.find((r: any) => r.roundNumber === g.currentRound)
  return {
    ...g,
    members: g.members.map((m: any) => {
      const contrib = currentRoundObj?.roundContributions?.find((c: any) => c.memberId === m.id)
      const withdrawals = g.rounds?.flatMap((r: any) =>
        (r.earlyWithdrawals ?? []).filter((w: any) => w.memberId === m.id)) ?? []
      return { ...m, paidThisRound: contrib ? Number(contrib.amountPaid) : 0, isExempt: contrib?.isExempt ?? false, withdrawals }
    }),
  }
}
