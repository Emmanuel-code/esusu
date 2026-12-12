import { toCamel, enrichGroup } from '@/lib/api-helpers'

// Aliased so the payload uses members/contributions/user/logs — the
// names the UI (and enrichGroup) actually read.
export const GROUP_SELECT = `
  *,
  members:group_members(*, user:users(id, name, avatar_url, trust_score, phone, total_payments, rounds_completed, verification_status)),
  guarantors:group_guarantors(id, member_id, guarantor_member_id, guarantor_user_id, cap_amount, charged_amount, status, created_at),
  debts:member_debts(id, member_id, user_id, kind, principal, seized_offset, repaid, status, reason, created_at),
  logs:group_logs(id, type, text, created_at),
  rounds(
    id, round_number, collector_id, due_date, payout_date, status, total_pot, total_collected, late_fee_pot_credit,
    contributions:round_contributions(id, member_id, amount_due, amount_paid, cash_paid, manual_paid, is_exempt, late_fee_applied, due_date, paid_at),
    early_withdrawals(id, member_id, amount, note, withdrawn_at)
  )
`

/** Camel-case + enrich + strip invite code / other members' phones for non-admins. */
export function presentGroup(raw: any, userId: string): Record<string, unknown> {
  const g = enrichGroup(toCamel(raw) as any, userId) as any
  const isAdmin = g.createdBy === userId
  if (!isAdmin) {
    delete g.inviteCode
    g.debts = (g.debts ?? []).filter((d: any) => d.userId === userId)
    g.guarantors = (g.guarantors ?? []).map((gr: any) =>
      gr.guarantorUserId === userId || (g.members ?? []).some((m: any) => m.id === gr.memberId && m.userId === userId)
        ? gr : { ...gr, capAmount: undefined, chargedAmount: undefined })
    g.members = (g.members ?? []).map((m: any) => {
      if (m.user && m.userId !== userId) {
        const { phone, ...rest } = m.user
        return { ...m, user: rest }
      }
      return m
    })
  }
  return g
}

/** Smallest free rotation position in 1..maxMembers, or null if full. */
export async function nextFreePosition(supa: any, groupId: string, maxMembers: number): Promise<number | null> {
  const { data } = await supa.from('group_members').select('position')
    .eq('group_id', groupId).in('status', ['active', 'pending_payment']).eq('waitlist', false)
  const taken = new Set((data ?? []).map((r: any) => r.position))
  for (let pos = 1; pos <= maxMembers; pos++) if (!taken.has(pos)) return pos
  return null
}
