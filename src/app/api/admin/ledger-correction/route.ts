import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAdmin, round2 } from '@/lib/api-helpers'
import { audit, notify, debtOutstanding, casRow, openDebtTotal } from '@/lib/failsafe-server'
import { createHash } from 'crypto'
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
  // Required: a retried correction with the same key is a no-op,
  // never a second debt/forgiveness.
  idempotencyKey: z.string().trim().min(8).max(100),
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

  // Validate group/member ownership chain.
  let groupId = p.data.groupId ?? null
  if (groupId) {
    const { data: group } = await supa.from('groups').select('id').eq('id', groupId).maybeSingle()
    if (!group) return apiErr('Group not found', 404)
  }
  if (p.data.memberId) {
    const { data: member } = await supa.from('group_members')
      .select('id,user_id,group_id').eq('id', p.data.memberId).maybeSingle()
    if (!member) return apiErr('Member not found', 404)
    if (member.user_id !== p.data.userId)
      return apiErr('memberId does not belong to this user', 403)
    if (groupId && member.group_id !== groupId)
      return apiErr('memberId does not belong to this group', 403)
    groupId = groupId ?? member.group_id
  }

  const reference = `CORR-${createHash('sha256').update(p.data.idempotencyKey).digest('hex').slice(0, 24)}`
  const { data: existingTx } = await supa.from('transactions')
    .select('id,amount,metadata').eq('provider_reference', reference).maybeSingle()
  if (existingTx)
    return apiOk({ recorded: true, duplicate: true, reference,
      amount: Number((existingTx.metadata as any)?.signedAmount ?? amount) })
  const { data: tx, error } = await supa.from('transactions').insert({
    user_id: p.data.userId, group_id: groupId,
    type: 'ledger_correction', status: 'success',
    amount: Math.abs(amount), currency: 'GHS', provider: 'ledger',
    provider_reference: reference,
    description: `Ledger correction ${amount > 0 ? '+' : '−'}${ghs(Math.abs(amount))}: ${p.data.reason}`,
    metadata: { signedAmount: amount, memberId: p.data.memberId ?? null, correctedBy: auth.userId, idempotencyKey: p.data.idempotencyKey },
    confirmed_at: new Date().toISOString(),
  }).select().single()
  if (error || !tx) {
    // Concurrent duplicate with the same idempotency key.
    const { data: raced } = await supa.from('transactions')
      .select('id').eq('provider_reference', reference).maybeSingle()
    if (raced) return apiOk({ recorded: true, duplicate: true, reference, amount })
    return apiErr('Failed to record correction', 500)
  }

  if (amount > 0) {
    await supa.from('member_debts').insert({
      group_id: groupId, member_id: p.data.memberId ?? null,
      user_id: p.data.userId, kind: 'correction', principal: amount,
      reason: p.data.reason, source_key: `correction:${p.data.idempotencyKey}`,
    }).then(() => null, () => null)
    if (p.data.memberId) await supa.from('group_members')
      .update({ default_flag: true }).eq('id', p.data.memberId)
  } else {
    // Reduce open debts oldest-first; never below zero.
    let left = Math.abs(amount)
    const { data: debts } = await supa.from('member_debts').select('*')
      .eq('user_id', p.data.userId).eq('status', 'open')
      .order('created_at', { ascending: true })
    for (const d of debts ?? []) {
      if (left <= 0) break
      // CAS on repaid so a concurrent repayment is never clobbered.
      const res = await casRow(supa, 'member_debts', d.id, 'repaid', (row) => {
        const applyNow = Math.min(left, debtOutstanding(row))
        if (applyNow <= 0) return null
        const repaid = round2(Number(row.repaid) + applyNow)
        const cleared = round2(Number(row.principal) - Number(row.seized_offset) - repaid) <= 0
        return { repaid, status: cleared ? 'cleared' : 'open',
          cleared_at: cleared ? new Date().toISOString() : null }
      })
      if (res?.applied) left = round2(left - (Number(res.row.repaid) - Number(res.before.repaid)))
    }
    // Debt cleared everywhere -> default flags come off.
    if ((await openDebtTotal(supa, p.data.userId)) <= 0)
      await supa.from('group_members').update({ default_flag: false, debt: 0 })
        .eq('user_id', p.data.userId).eq('default_flag', true)
  }

  await notify(supa, p.data.userId, 'system', 'Ledger correction',
    `A correction of ${amount > 0 ? '+' : '−'}${ghs(Math.abs(amount))} was recorded on your account. Reason: ${p.data.reason}. Contact support via the Support page if this is wrong.`)
  await audit(supa, auth.userId, 'ledger_correction', {
    targetType: 'user', targetId: p.data.userId, groupId: groupId ?? undefined,
    detail: { amount, reference }, reason: p.data.reason,
  })
  return apiOk({ recorded: true, reference, amount })
}
