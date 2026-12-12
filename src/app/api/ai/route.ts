import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, rateLimit } from '@/lib/api-helpers'

const schema = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(4000) })).min(1).max(40),
  context: z.record(z.unknown()).optional(),
})

function buildSystem(user: any, context: any): string {
  const groups = (context?.groups ?? []) as any[]
  const atRisk = groups.flatMap((g: any) => g.atRisk ?? []).join(', ') || 'none'
  const onTime = user?.total_payments ? Math.round((user.on_time_payments / user.total_payments) * 100) : 0
  return `You are an expert AI advisor for Susu — a rotating savings group (tontine/njangi) app for West Africa.

USER: ${user?.name ?? 'Member'} | Trust: ${user?.trust_score ?? 80}/100 | On-time: ${onTime}% | Streak: ${user?.streak ?? 0} | Premium: ${user?.is_premium ? 'Yes' : 'No'}
 
GROUPS:
${groups.length ? groups.map((g: any) => `- "${g.name}" (${g.status}): Round ${g.currentRound ?? 0}, GHS ${g.amount}/round${g.atRisk?.length ? ` ⚠ At-risk: ${g.atRisk.join(', ')}` : ''}`)
      .join('\n') : '- None yet'}

AT-RISK MEMBERS: ${atRisk}

SUSU RULES:
1. Collector is EXEMPT from paying their own collection round
2. Members can pay in installments
3. Premium members can withdraw early (only from what others have paid in)
4. Collateral is seized on forfeit if member already collected
5. Groups auto-start when all slots fill and collateral confirmed
6. No new members once cycle is active
7. Forfeit debt = remaining rounds × contribution
8. Trust: +3 full pay, +1 partial, −35 forfeit, −10 exit

STYLE: Warm, concise (max 200 words), practical. Bold **key figures**. Use Ghanaian/Nigerian context naturally. Draft WhatsApp reminders in informal local tone when asked.`
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  if (!(await rateLimit(`ai:${auth.userId}`, 20, 60 * 60 * 1000))) return apiErr('Rate limit: 20 messages/hour', 429)

  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { messages, context } = p.data
  const { data: user } = await auth.supabase.from('users')
    .select('name,trust_score,is_premium,on_time_payments,total_payments,total_contributed,rounds_completed,streak')
    .eq('id', auth.userId).single()
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: 'claude-3-5-sonnet-20241022', max_tokens: 1024, system: buildSystem(user, context), messages }),
    })
    if (!resp.ok) { console.error('[AI]', await resp.text()); return apiErr('AI temporarily unavailable', 503) }
    const data = await resp.json()
    const reply = data.content?.map((b: any) => b.text ?? '').join('') ?? ''
    return apiOk({ reply })
  } catch (e) {
    console.error('[AI network error]', e)
    return apiErr('AI service unavailable', 503)
  }
}
