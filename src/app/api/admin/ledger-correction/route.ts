import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAdmin, round2, genRef } from '@/lib/api-helpers'
import { audit, notify, debtOutstanding } from '@/lib/failsafe-server'
import { ghs } from '@/lib/failsafe'

// Ledger-only corrections: balances are never edited silently.
// A correction is a signed ledger entry with a mandatory reason,
// applied to the member's debt ledger and audit-logged.
const schema = z.object({
  userId: z.string().uuid(),
  groupId: z.string().uuid().optional(),
  memberId: z.string().uuid().optional(),
  // Positive = member owes more; negative = debt forgiven/reduced.
  amount: z.number().finite().refine(n => n !== 0, 'Amount cannot be zero'),
  reason: z.string().trim().min(5).max(300),
})

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const amount = round2(p.data.amount)
  if (Math.abs(amount) > 5000) return apiErr('Correction too large (max GH₵5,000 per correction; larger needs a support case + second review)', 400)
  if (p.data.userId === auth.userId) return apiErr('Admins cannot correct their own ledger', 403)

  const { data: target } = await supa.from('users').select('id,name').eq('id', p.data.userId).maybeSingle()
  if (!target) return apiErr('User not found', 404)

  const reference = genRef('CORR')
  const { data: tx, error } = await supa.from('transactions').insert({
    user_id: p.data.userId, group_id: p.data.groupId ?? null,
    type: 'ledger_correction', status: 'success',
    amount: Math.abs(amount), currency: 'GHS', provider: 'ledger',
    provider_reference: reference,
    description: `Ledger correction ${amount > 0 ? '+' : '−'}${ghs(Math.abs(amount))}: ${p.data.reason}`,
    metadata: { signedAmount: amount, memberId: p.data.memberId ?? null, correctedBy: auth.userId },
    confirmed_at: new Date().toISOString(),
  }).select().single()
  if (error || !tx) return apiErr('Failed to record correction', 500)

  if (amount > 0) {
    await supa.from('member_debts').insert({
      group_id: p.data.groupId ?? null, member_id: p.data.memberId ?? null,
      user_id: p.data.userId, kind: 'correction', principal: amount,
      reason: p.data.reason, source_key: `correction:${reference}`,
    })
  } else {
    // Reduce open debts oldest-first; never below zero.
    let left = Math.abs(amount)
    const { data: debts } = await supa.from('member_debts').select('*')
      .eq('user_id', p.data.userId).eq('status', 'open')
      .order('created_at', { ascending: true })
    for (const d of debts ?? []) {
      if (left <= 0) break
      const apply = Math.min(left, debtOutstanding(d))
      if (apply <= 0) continue
      const repaid = round2(Number(d.repaid) + apply)
      const cleared = round2(Number(d.principal) - Number(d.seized_offset) - repaid) <= 0
      await supa.from('member_debts').update({
        repaid, status: cleared ? 'cleared' : 'open',
        cleared_at: cleared ? new Date().toISOString() : null,
      }).eq('id', d.id)
      left = round2(left - apply)
    }
  }

  await notify(supa, p.data.userId, 'system', 'Ledger correction',
    `A correction of ${amount > 0 ? '+' : '−'}${ghs(Math.abs(amount))} was recorded on your account. Reason: ${p.data.reason}. Contact support via the Support page if this is wrong.`)
  await audit(supa, auth.userId, 'ledger_correction', {
    targetType: 'user', targetId: p.data.userId, groupId: p.data.groupId,
    detail: { amount, reference }, reason: p.data.reason,
  })
  return apiOk({ recorded: true, reference, amount })
}
