import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, rateLimit, isPremiumActive } from '@/lib/api-helpers'

const schema = z.object({
  messages: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().min(1).max(4000),
  })).min(1).max(40),
  context: z.object({
    groups: z.array(z.object({
      name: z.string().max(80),
      status: z.string().max(30).optional(),
      currentRound: z.number().int().min(0).max(100).optional(),
      amount: z.number().min(0).max(1000000).optional(),
      atRisk: z.array(z.string().max(80)).max(20).optional(),
    })).max(20).optional(),
  }).optional(),
})

function buildSystem(user: any, context: any): string {
  const groups = (context?.groups ?? []) as any[]
  const atRisk = groups.flatMap((g: any) => g.atRisk ?? []).join(', ') || 'none'
  const onTime = user?.total_payments ? Math.round((user.on_time_payments / user.total_payments) * 100) : 0
  return `You are an expert AI advisor for Susu — a rotating savings group (tontine/njangi) app for West Africa.

USER: ${user?.name ?? 'Member'} | Trust: ${user?.trust_score ?? 80}/100 | On-time: ${onTime}% | Streak: ${user?.streak ?? 0} | Premium: Yes

GROUPS:
${groups.length ? groups.map((g: any) => `- "${g.name}" (${g.status ?? 'unknown'}): Round ${g.currentRound ?? 0}, GHS ${g.amount ?? 0}/round${g.atRisk?.length ? ` ⚠ At-risk: ${g.atRisk.join(', ')}` : ''}`).join('\n') : '- None yet'}

AT-RISK MEMBERS: ${atRisk}

SUSU RULES:
1. Collector is EXEMPT from paying their own collection round; pot = amount × (members − 1)
2. Members can pay in installments
3. Premium members can withdraw early (only from what others have paid in)
4. Collateral is seized on forfeit if member already collected
5. Groups auto-start when all slots fill and collateral confirmed
6. No new members once cycle is active
7. Forfeit debt = remaining rounds after current × contribution
8. Trust score: base 50 + up to 30 on-time + up to 15 rounds + up to 5 streak − 20 per forfeit (0–100)

STYLE: Warm, concise (max 200 words), practical. Bold **key figures**. Use Ghanaian/Nigerian context naturally. Draft WhatsApp reminders in informal local tone when asked.`
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  // AI advice is a Premium perk.
  const { data: user } = await auth.supabase.from('users')
    .select('name,trust_score,is_premium,premium_expires_at,on_time_payments,total_payments,total_contributed,rounds_completed,streak')
    .eq('id', auth.userId).maybeSingle()
  if (!isPremiumActive(user)) return apiErr('AI advisor is a Premium feature. Upgrade to Premium to use it.', 403)

  if (!(await rateLimit(`ai:${auth.userId}`, 20, 60 * 60 * 1000, { failClosed: true })))
    return apiErr('Rate limit: 20 messages/hour', 429)

  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return apiErr('AI temporarily unavailable', 503)
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-20241022',
        max_tokens: 1024,
        system: buildSystem(user, p.data.context),
        messages: p.data.messages,
      }),
      signal: AbortSignal.timeout(30000),
    })
    if (!resp.ok) {
      console.error('[AI] upstream status', resp.status)
      return apiErr('AI temporarily unavailable', 503)
    }
    const data = await resp.json()
    const reply = data.content?.map((b: any) => b.text ?? '').join('') ?? ''
    if (!reply) return apiErr('AI temporarily unavailable', 503)
    return apiOk({ reply })
  } catch (e) {
    console.error('[AI network error]', (e as Error).message)
    return apiErr('AI service unavailable', 503)
  }
}
