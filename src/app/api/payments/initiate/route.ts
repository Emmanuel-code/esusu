import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAuth, genRef, rateLimit, round2, PREMIUM_PRICES } from '@/lib/api-helpers'
import { Paystack, PaystackError, MOMO_CHARGE_CODES } from '@/lib/services'
import { normalizeAnyPhone, toGhanaLocalAccount } from '@/lib/phone'
import { reservationFits, chargeBreakdown } from '@/lib/failsafe'

const uuid = z.string().uuid()
const schema = z.object({
  // Client amount is only a hint (installments); the server derives and
  // caps the real charge for every type.
  amount: z.number().positive().max(1000000).optional(),
  type: z.enum(['contribution', 'collateral', 'late_fee', 'premium', 'upfront', 'debt_repayment']),
  groupId: uuid.optional(),
  roundId: uuid.optional(),
  contributionId: uuid.optional(),
  memberId: uuid.optional(),
  debtId: uuid.optional(),
  paymentMethodId: z.string().max(64).optional(),
  note: z.string().max(200).optional(),
  metadata: z.record(z.unknown()).optional(),
})

const newMethodSchema = z.object({
  type: z.enum(['momo', 'bank']),
  provider: z.string().min(2).max(40),
  number: z.string().min(6).max(24),
})

const is2dp = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-9

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  if (!(await rateLimit(`pay:initiate:${auth.userId}`, 30, 60 * 60 * 1000, { failClosed: true })))
    return apiErr('Too many payment attempts. Try again later.', 429)

  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { type, groupId, roundId, contributionId, memberId, debtId, paymentMethodId, note } = p.data
  const clientAmount = p.data.amount !== undefined ? round2(p.data.amount) : undefined
  if (clientAmount !== undefined && !is2dp(p.data.amount!)) return apiErr('Amount must have at most 2 decimal places', 400)
  const supa = auth.supabase

  // Only two client metadata fields are ever read: plan + newMethod.
  const rawMeta = (p.data.metadata ?? {}) as Record<string, unknown>
  let newMethod: { type: string; provider: string; number: string } | null = null
  if (rawMeta.newMethod !== undefined && rawMeta.newMethod !== null) {
    const nm = newMethodSchema.safeParse(rawMeta.newMethod)
    if (!nm.success) return apiErr('Invalid payment method details', 400)
    if (nm.data.type === 'momo') {
      const normalized = normalizeAnyPhone(nm.data.number)
      if (!normalized) return apiErr('Invalid mobile money number', 400)
      newMethod = { type: nm.data.type, provider: nm.data.provider, number: normalized }
    } else {
      newMethod = { type: nm.data.type, provider: nm.data.provider, number: nm.data.number.replace(/[^\d]/g, '') }
      if (newMethod.number.length < 6) return apiErr('Invalid bank account number', 400)
    }
  }

  let pm: any = null
  if (paymentMethodId && paymentMethodId !== '__new__') {
    const { data } = await supa.from('payment_methods')
      .select('*').eq('id', paymentMethodId).eq('user_id', auth.userId).maybeSingle()
    if (!data) return apiErr('Payment method not found', 404)
    pm = data
  }

  // ── Derive amount + validate ownership chain per type ─────
  let amount: number
  let txGroupId: string | null = null
  let txRoundId: string | null = null
  let txContributionId: string | null = null
  const serverMeta: Record<string, unknown> = {
    paymentMethodId: paymentMethodId ?? null,
    newMethod,
  }

  if (type === 'debt_repayment') {
    if (!debtId) return apiErr('debtId required', 400)
    const { data: debt } = await supa.from('member_debts').select('*')
      .eq('id', debtId).eq('user_id', auth.userId).eq('status', 'open').maybeSingle()
    if (!debt) return apiErr('Open debt not found for your account', 404)
    const outstanding = round2(Number(debt.principal) - Number(debt.seized_offset) - Number(debt.repaid))
    if (outstanding <= 0) return apiErr('Debt already cleared', 400)
    amount = clientAmount ?? outstanding
    if (amount > outstanding) return apiErr(`Only GHS ${outstanding.toFixed(2)} of this debt remains`, 400)
    txGroupId = debt.group_id
    serverMeta.obligationCap = outstanding
    serverMeta.debtId = debt.id
    serverMeta.memberId = debt.member_id
  } else if (type === 'premium') {
    const plan = rawMeta.plan
    if (plan !== 'monthly' && plan !== 'yearly') return apiErr('metadata.plan must be monthly or yearly', 400)
    amount = PREMIUM_PRICES[plan]
    serverMeta.plan = plan
  } else {
    if (!groupId) return apiErr('groupId required', 400)
    const { data: group } = await supa.from('groups').select('*').eq('id', groupId).maybeSingle()
    if (!group) return apiErr('Group not found', 404)
    const { data: member } = await supa.from('group_members').select('*')
      .eq('group_id', groupId).eq('user_id', auth.userId).maybeSingle()
    if (!member) return apiErr('You are not a member of this group', 403)
    if (memberId && memberId !== member.id) return apiErr('memberId does not belong to you', 403)
    if (['exited', 'forfeit', 'suspended'].includes(member.status))
      return apiErr('Your membership is not active', 403)
    if (member.status === 'pending_payment' && !['collateral', 'upfront'].includes(type))
      return apiErr('Pay your upfront amount first — your spot is not active yet', 403)
    txGroupId = groupId
    serverMeta.memberId = member.id
    serverMeta.groupId = groupId

    if (type === 'collateral' || type === 'upfront') {
      if (group.cycle_status !== 'filling') return apiErr('Collateral is only payable while the group is filling', 400)
      if (member.collateral_paid && type === 'collateral') return apiErr('Collateral already paid', 400)
      // Per-member due (platform floor for new/unproven members).
      const due = round2(Number(member.collateral_due ?? group.collateral))
      if (type === 'upfront') {
        if (!group.pay_before_join) return apiErr('This group does not use pay-before-join', 400)
        if (member.status !== 'pending_payment') return apiErr('Upfront already paid — your spot is active', 400)
        amount = round2(due + Number(group.amount))
        serverMeta.obligationCap = amount
        serverMeta.collateralDue = due
        serverMeta.firstContribution = round2(Number(group.amount))
      } else {
        amount = due
        serverMeta.obligationCap = amount
        if (amount <= 0) return apiErr('This group requires no collateral', 400)
      }
    } else {
      // contribution | late_fee — need the caller's contribution row
      // in the group's current, open round.
      if (!roundId) return apiErr('roundId required', 400)
      const { data: round } = await supa.from('rounds').select('*')
        .eq('id', roundId).eq('group_id', groupId).maybeSingle()
      if (!round) return apiErr('Round not found in this group', 404)
      if (round.status !== 'open') return apiErr('This round is not open', 400)
      if (round.round_number !== group.current_round) return apiErr('Payments are only accepted for the current round', 400)
      const { data: contrib } = await supa.from('round_contributions').select('*')
        .eq('round_id', roundId).eq('member_id', member.id).maybeSingle()
      if (!contrib) return apiErr('No contribution record for you in this round', 404)
      if (contributionId && contributionId !== contrib.id)
        return apiErr('contributionId does not belong to you in this round', 403)
      txRoundId = roundId
      txContributionId = contrib.id
      serverMeta.roundId = roundId
      serverMeta.contributionId = contrib.id

      if (type === 'contribution') {
        if (contrib.is_exempt) return apiErr('You are the collector this round and are exempt', 400)
        const remaining = round2(Number(contrib.amount_due) - Number(contrib.amount_paid))
        if (remaining <= 0) return apiErr('Contribution already paid in full', 400)
        amount = clientAmount ?? remaining
        serverMeta.obligationCap = remaining
        if (amount > remaining) return apiErr(`Only GHS ${remaining.toFixed(2)} remains due`, 400)
      } else {
        // late_fee_applied IS the outstanding fee: the webhook
        // reduces it as fees are paid, so do not subtract paid
        // fees again here.
        const outstanding = round2(Number(contrib.late_fee_applied ?? 0))
        if (outstanding <= 0) return apiErr('Late fee already paid', 400)
        amount = clientAmount ?? outstanding
        serverMeta.obligationCap = outstanding
        if (amount > outstanding) return apiErr(`Only GHS ${outstanding.toFixed(2)} late fee outstanding`, 400)
      }
    }
  }

  if (!(amount > 0)) return apiErr('Invalid amount', 400)

  // Pending charges reserve their amount: many full-amount pendings
  // can no longer all be paid into the same obligation.
  if (type !== 'premium') {
    let q = supa.from('transactions').select('amount,expires_at')
      .eq('user_id', auth.userId).eq('type', type).eq('status', 'pending')
    if (txContributionId) q = q.eq('contribution_id', txContributionId)
    else if (serverMeta.debtId) q = q.eq('metadata->>debtId', String(serverMeta.debtId))
    else if (serverMeta.memberId) q = q.eq('metadata->>memberId', String(serverMeta.memberId))
    const { data: pendings } = await q
    const now = Date.now()
    const livePending = round2((pendings ?? [])
      .filter((t: any) => !t.expires_at || new Date(t.expires_at).getTime() > now)
      .reduce((sum: number, t: any) => sum + Number(t.amount), 0))
    // Cap = full obligation for fixed-amount types; for installment
    // types amount was already capped at remaining, so reserve-check
    // against amount+remaining headroom via stored cap if present.
    const cap = Number(serverMeta.obligationCap ?? amount)
    if (!reservationFits(amount, cap, livePending))
      return apiErr(`A payment of GHS ${livePending.toFixed(2)} for this is already pending. Finish or wait for it to expire (2 hours) before paying again — do not pay twice.`, 409)
  }
  // Paystack 1.95% collection fee passed to the member, visible
  // before paying. tx.amount stays the base obligation (pot
  // accounting unchanged); metadata carries fee + charge total.
  const { paymentFee, total: chargeTotal } = chargeBreakdown(amount, type)
  serverMeta.baseAmount = amount
  serverMeta.paymentFee = paymentFee
  serverMeta.chargeTotal = chargeTotal
  const reference = genRef('PAY')
  const { data: tx, error: txErr } = await supa.from('transactions').insert({
    user_id: auth.userId, group_id: txGroupId, round_id: txRoundId,
    contribution_id: txContributionId, type, status: 'pending',
    amount, currency: 'GHS',
    provider: pm ? pm.provider : newMethod?.provider ?? 'paystack',
    provider_reference: reference, description: note ?? `Susu ${type}`, note: note ?? null,
    metadata: serverMeta, expires_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
  }).select().single()
  if (txErr || !tx) return apiErr('Failed to create transaction', 500)

  // Post-insert reservation recheck: two concurrent initiates can
  // both pass the pre-check; ordered by creation, any reservation
  // that pushes the live pending total over the obligation cap
  // fails itself before a charge is created.
  if (type !== 'premium') {
    let q = supa.from('transactions').select('id,amount,expires_at,initiated_at')
      .eq('user_id', auth.userId).eq('type', type).eq('status', 'pending')
      .order('initiated_at', { ascending: true }).order('id', { ascending: true })
    if (txContributionId) q = q.eq('contribution_id', txContributionId)
    else if (serverMeta.debtId) q = q.eq('metadata->>debtId', String(serverMeta.debtId))
    else if (serverMeta.memberId) q = q.eq('metadata->>memberId', String(serverMeta.memberId))
    const { data: pendings } = await q
    const nowMs = Date.now()
    let cumulative = 0
    for (const t of pendings ?? []) {
      if (t.expires_at && new Date(t.expires_at).getTime() <= nowMs) continue
      cumulative = round2(cumulative + Number(t.amount))
      if (t.id === tx.id) break
    }
    const cap = Number(serverMeta.obligationCap ?? amount)
    if (cumulative > round2(cap) + 0.001) {
      await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() })
        .eq('id', tx.id).eq('status', 'pending')
      return apiErr('A payment for this is already pending. Finish or wait for it to expire (2 hours) before paying again — do not pay twice.', 409)
    }
  }

  try {
    const rawPhone = pm?.type === 'momo' ? pm.number : newMethod?.type === 'momo' ? newMethod.number : undefined
    const momoPhone = rawPhone ? (toGhanaLocalAccount(rawPhone) ?? normalizeAnyPhone(rawPhone) ?? undefined) : undefined
    const momoProvider = pm?.type === 'momo'
      ? MOMO_CHARGE_CODES[pm.provider] ?? 'mtn'
      : newMethod?.type === 'momo' ? MOMO_CHARGE_CODES[newMethod.provider] ?? 'mtn' : undefined
    const channels = (pm?.type === 'bank' || newMethod?.type === 'bank') ? ['bank_transfer'] : ['mobile_money']
    const { data: userRow } = await supa.from('users').select('email').eq('id', auth.userId).maybeSingle()

    const result = await Paystack.initializeTransaction({
      email: userRow?.email || `${auth.userId}@susu.app`,
      amount: chargeTotal, currency: 'GHS', reference,
      callbackUrl: `${(process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '')}/api/payments/callback?ref=${reference}`,
      channels,
      metadata: { transactionId: tx.id, userId: auth.userId, type, ...serverMeta, newMethod: undefined },
      mobileMoneyPhone: momoPhone, mobileMoneyProvider: momoProvider,
    })
    return apiOk({
      transactionId: tx.id, reference, amount, baseAmount: amount,
      paymentFee, total: chargeTotal, currency: 'GHS',
      authorizationUrl: result.authorization_url, accessCode: result.access_code,
    })
  } catch (e) {
    console.error('[payments/initiate]', e)
    if (e instanceof PaystackError && e.ambiguous) {
      // Paystack may have created it; leave pending for webhook/status.
      return apiErr('Payment initiation is unconfirmed. Check payment status before retrying.', 503)
    }
    await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() }).eq('id', tx.id)
    return apiErr('Payment initiation failed. Please try again.', 503)
  }
}
