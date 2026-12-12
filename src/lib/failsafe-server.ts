// Server-side fail-safe enforcement. Every money movement here is
// ledger-first and idempotent (unique source/idempotency keys), and
// every step notifies the people affected with exact amounts.
// NOTE: eSusu cannot force-debit a MoMo account. Seizure only moves
// collateral already paid in; the rest is a recorded, repayable debt.
import { createHash } from 'crypto'
import { round2, genRef } from '@/lib/api-helpers'
import { Paystack, PaystackError, ensureTransferRecipient, MOMO_TRANSFER_CODES } from '@/lib/services'
import { toGhanaLocalAccount, normalizeAnyPhone } from '@/lib/phone'
import { recordLedger, cashInEntries, cashOutEntries } from '@/lib/ledger'
import {
  ghs, seizeMath, guarantorCharge, namesMatch, coolingHold,
  needsGuarantor, CURRENT_RULES_VERSION, groupRulesSnapshot, isProven, TRUSTED_POT_CAP,
} from '@/lib/failsafe'

type Supa = any

export async function notify(supa: Supa, userId: string, type: string, title: string, body: string, actionUrl?: string) {
  await supa.from('notifications').insert({ user_id: userId, type, title, body, action_url: actionUrl ?? null })
}
export async function groupLog(supa: Supa, groupId: string, userId: string | null, type: string, text: string) {
  await supa.from('group_logs').insert({ group_id: groupId, user_id: userId, type, text })
}
export async function audit(supa: Supa, actorId: string | null, action: string,
  o: { targetType?: string; targetId?: string; groupId?: string; detail?: unknown; reason?: string } = {}) {
  await supa.from('admin_audit_log').insert({
    actor_id: actorId, action, target_type: o.targetType ?? null,
    target_id: o.targetId ?? null, group_id: o.groupId ?? null,
    detail: o.detail ?? {}, reason: o.reason ?? null,
  })
}
export async function flagFraud(supa: Supa, kind: string, detail: string,
  o: { userId?: string; groupId?: string; sourceKey: string }) {
  await supa.from('fraud_flags').upsert(
    { kind, detail, user_id: o.userId ?? null, group_id: o.groupId ?? null, source_key: o.sourceKey },
    { onConflict: 'source_key', ignoreDuplicates: true })
}

export const debtOutstanding = (d: any) =>
  round2(Math.max(0, Number(d.principal) - Number(d.seized_offset) - Number(d.repaid)))

export async function openDebtTotal(supa: Supa, userId: string): Promise<number> {
  const { data } = await supa.from('member_debts').select('principal,seized_offset,repaid')
    .eq('user_id', userId).eq('status', 'open')
  return round2((data ?? []).reduce((s: number, d: any) => s + debtOutstanding(d), 0))
}

/** Block joining/creating groups while a debt or fraud hold is open. */
export async function standingBlock(supa: Supa, userId: string): Promise<string | null> {
  const { data: u } = await supa.from('users')
    .select('fraud_hold,fraud_hold_reason').eq('id', userId).maybeSingle()
  if (u?.fraud_hold)
    return `Your account is on hold: ${u.fraud_hold_reason ?? 'under review'}. Contact support via the Support page.`
  const owed = await openDebtTotal(supa, userId)
  if (owed > 0)
    return `You have an unpaid susu debt of ${ghs(owed)}. Repay it in the app before joining or creating a new group.`
  return null
}

export async function recordRulesAcceptance(supa: Supa, userId: string, group: any) {
  const snap = groupRulesSnapshot({
    name: group.name, amount: Number(group.amount), frequency: group.frequency,
    maxMembers: group.max_members, collateral: Number(group.collateral),
    lateFee: Number(group.late_fee), graceDays: group.grace_days,
    platformFeePercent: group.platform_fee_percent,
    payBeforeJoin: group.pay_before_join, guarantorRequired: group.guarantor_required,
    earlyWithdrawalAllowed: group.early_withdrawal_allowed,
    earlyWithdrawalFeePercent: group.early_withdrawal_fee_percent,
    newMemberCollectLast: group.new_member_collect_last,
    rulesVersion: group.rules_version, trustedCircle: group.trusted_circle,
  })
  // Unique index is on an expression; insert and ignore duplicates.
  await supa.from('rules_acceptances').insert(
    { user_id: userId, group_id: group.id, rules_version: snap.rulesVersion, group_rules: snap })
  await supa.from('group_members').update({ rules_version_accepted: snap.rulesVersion })
    .eq('group_id', group.id).eq('user_id', userId)
  return snap
}

export const requiredRulesVersion = (group: any) =>
  Math.max(Number(group.rules_version ?? CURRENT_RULES_VERSION), CURRENT_RULES_VERSION)

/**
 * Create (or fetch) a debt, seize the member's collateral against it
 * (partial: only what's owed), charge their guarantor for the rest up
 * to cap, flag + notify. Idempotent on sourceKey: a replay returns
 * the existing debt without seizing twice.
 */
export async function applyDefault(supa: Supa, o: {
  group: any; member: any; owed: number; kind: 'default' | 'exit'
  reason: string; sourceKey: string; actorId?: string | null
  contributionId?: string | null
}): Promise<{ debt: any; seized: number; guarantorCharged: number; outstanding: number; replay: boolean }> {
  const { group, member } = o
  const owed = round2(o.owed)
  const { data: existing } = await supa.from('member_debts')
    .select('*').eq('source_key', o.sourceKey).maybeSingle()
  // Replay: return only if seizure already recorded; a crash after
  // the debt insert resumes instead of trapping the default half-done.
  let debt = existing
  if (existing) {
    const { data: seizeRow } = await supa.from('collateral_seizures')
      .select('id').eq('idempotency_key', `seize:${o.sourceKey}`).maybeSingle()
    const collateralLeft = round2(Number(member.collateral_balance ?? 0))
    if (seizeRow || collateralLeft <= 0 || debtOutstanding(existing) <= 0) {
      return { debt: existing, seized: Number(existing.seized_offset), guarantorCharged: 0, outstanding: debtOutstanding(existing), replay: true }
    }
  } else {
    const { data: created, error } = await supa.from('member_debts').insert({
      group_id: group.id, member_id: member.id, user_id: member.user_id,
      kind: o.kind, principal: owed, reason: o.reason, source_key: o.sourceKey,
    }).select().single()
    if (error || !created) throw new Error(`Failed to record debt: ${error?.message ?? 'unknown'}`)
    debt = created
  }

  // ── Seize collateral (only what's owed) ──
  const collateralBefore = round2(Number(member.collateral_balance ?? 0))
  const { seized, remainderCollateral } = seizeMath(owed, collateralBefore)
  if (seized > 0) {
    const { error: seizeErr } = await supa.from('collateral_seizures').insert({
      group_id: group.id, member_id: member.id, user_id: member.user_id, debt_id: debt.id,
      amount: seized, owed_before: owed, collateral_before: collateralBefore,
      remainder: remainderCollateral, reason: o.reason,
      idempotency_key: `seize:${o.sourceKey}`,
    })
    if (seizeErr) throw new Error(`Collateral seizure failed: ${seizeErr.message}`)
    {
      await supa.from('group_members').update({
        collateral_balance: remainderCollateral,
        collateral_seized_total: round2(Number(member.collateral_seized_total ?? 0) + seized),
        collateral_paid: remainderCollateral > 0 ? member.collateral_paid : false,
      }).eq('id', member.id)
      await supa.from('member_debts').update({ seized_offset: seized }).eq('id', debt.id)
      await supa.from('transactions').insert({
        user_id: member.user_id, group_id: group.id, type: 'collateral_seize',
        status: 'success', amount: seized, currency: 'GHS', provider: 'ledger',
        provider_reference: `SEIZE-${createHash('sha256').update(o.sourceKey).digest('hex').slice(0, 24)}`,
        description: `Collateral applied to debt — ${group.name}`,
        metadata: { debtId: debt.id, memberId: member.id, reason: o.reason },
        confirmed_at: new Date().toISOString(),
      })
      // Seized money covers the missed contribution so the pot is whole.
      if (o.contributionId) {
        const { data: contrib } = await supa.from('round_contributions')
          .select('*').eq('id', o.contributionId).maybeSingle()
        if (contrib) {
          const newPaid = Math.min(Number(contrib.amount_due), round2(Number(contrib.amount_paid) + seized))
          const appliedCash = round2(newPaid - Number(contrib.amount_paid))
          await supa.from('round_contributions').update({
            amount_paid: newPaid,
            cash_paid: round2(Number(contrib.cash_paid ?? 0) + appliedCash),
          }).eq('id', contrib.id)
          const { data: contribs } = await supa.from('round_contributions')
            .select('amount_paid').eq('round_id', contrib.round_id)
          await supa.from('rounds').update({
            total_collected: round2((contribs ?? []).reduce((s: number, c: any) => s + Number(c.amount_paid), 0)),
          }).eq('id', contrib.round_id)
        }
      }
    }
  }

  let outstanding = round2(owed - seized)

  // ── Charge guarantor up to cap ──
  let guarantorCharged = 0
  if (outstanding > 0) {
    const { data: guar } = await supa.from('group_guarantors').select('*')
      .eq('group_id', group.id).eq('member_id', member.id)
      .in('status', ['accepted', 'charged']).maybeSingle()
    if (guar) {
      guarantorCharged = guarantorCharge(outstanding, Number(guar.cap_amount), Number(guar.charged_amount))
      if (guarantorCharged > 0) {
        const { data: gMember } = await supa.from('group_members')
          .select('*').eq('id', guar.guarantor_member_id).maybeSingle()
        // Guarantor's own collateral is seized first; rest is their debt.
        const gSeize = seizeMath(guarantorCharged, Number(gMember?.collateral_balance ?? 0))
        const { data: gDebt, error: gDebtErr } = await supa.from('member_debts').insert({
          group_id: group.id, member_id: guar.guarantor_member_id,
          user_id: guar.guarantor_user_id, kind: 'guarantor',
          principal: guarantorCharged, seized_offset: gSeize.seized,
          reason: `Guarantor charge for a default in "${group.name}" (cap ${ghs(Number(guar.cap_amount))})`,
          source_key: `guarantor:${o.sourceKey}`,
        }).select().single()
        if (gDebtErr || !gDebt) throw new Error(`Guarantor charge failed: ${gDebtErr?.message ?? 'unknown'}`)
        if (gSeize.seized > 0 && gMember) {
          await supa.from('collateral_seizures').insert({
            group_id: group.id, member_id: gMember.id, user_id: guar.guarantor_user_id,
            debt_id: gDebt.id, amount: gSeize.seized, owed_before: guarantorCharged,
            collateral_before: Number(gMember.collateral_balance ?? 0),
            remainder: gSeize.remainderCollateral, reason: 'Guarantor collateral applied',
            idempotency_key: `seize:guarantor:${o.sourceKey}`,
          })
          await supa.from('group_members').update({
            collateral_balance: gSeize.remainderCollateral,
            collateral_seized_total: round2(Number(gMember.collateral_seized_total ?? 0) + gSeize.seized),
          }).eq('id', gMember.id)
          // Guarantor collateral seized is real cash: allocate it to
          // the shorted contribution so the pot is funded, not kept.
          if (o.contributionId) {
            const { data: contrib } = await supa.from('round_contributions')
              .select('*').eq('id', o.contributionId).maybeSingle()
            if (contrib) {
              const newPaid = Math.min(Number(contrib.amount_due), round2(Number(contrib.amount_paid) + gSeize.seized))
              await supa.from('round_contributions').update({
                amount_paid: newPaid,
                cash_paid: round2(Number(contrib.cash_paid ?? 0) + round2(newPaid - Number(contrib.amount_paid))),
              }).eq('id', contrib.id)
            }
          }
        }
        await supa.from('group_guarantors').update({
          charged_amount: round2(Number(guar.charged_amount) + guarantorCharged),
          status: 'charged', updated_at: new Date().toISOString(),
        }).eq('id', guar.id)
        // The covered debt shrinks by what the guarantor now carries.
        await supa.from('member_debts')
          .update({ repaid: round2(Number(debt.repaid ?? 0) + guarantorCharged) }).eq('id', debt.id)
        outstanding = round2(outstanding - guarantorCharged)
        await notify(supa, guar.guarantor_user_id, 'forfeit', 'Guarantor charge',
          `A member you guaranteed in "${group.name}" defaulted. ${ghs(guarantorCharged)} of your ${ghs(Number(guar.cap_amount))} guarantee has been charged${gSeize.seized > 0 ? ` (${ghs(gSeize.seized)} from your collateral)` : ''}. ${gSeize.debtAfterSeize > 0 ? `${ghs(gSeize.debtAfterSeize)} remains as a debt to repay in the app.` : 'Nothing further is owed by you on this charge.'}`,
          `/groups/${group.id}`)
        await groupLog(supa, group.id, o.actorId ?? null, 'forfeit',
          `Guarantor charged ${ghs(guarantorCharged)} (cap ${ghs(Number(guar.cap_amount))}) for a member default.`)
      }
    }
  }

  // ── Flag, trust hit, notify ──
  const { data: freshDebt } = await supa.from('member_debts').select('*').eq('id', debt.id).maybeSingle()
  const finalOutstanding = freshDebt ? debtOutstanding(freshDebt) : outstanding
  if (finalOutstanding <= 0) {
    await supa.from('member_debts')
      .update({ status: 'cleared', cleared_at: new Date().toISOString() }).eq('id', debt.id)
  }
  await supa.from('group_members').update({
    default_flag: true, defaulted_at: new Date().toISOString(),
    debt: round2(Number(member.debt ?? 0) + finalOutstanding),
  }).eq('id', member.id)
  const { data: u } = await supa.from('users').select('default_count,name').eq('id', member.user_id).maybeSingle()
  await supa.from('users').update({ default_count: (u?.default_count ?? 0) + 1 }).eq('id', member.user_id)
  await supa.rpc('recalculate_trust_score', { p_user_id: member.user_id })

  await groupLog(supa, group.id, o.actorId ?? null, 'forfeit',
    `⚠ Default: ${u?.name ?? 'A member'} owed ${ghs(owed)}. Collateral applied ${ghs(seized)}${guarantorCharged > 0 ? `, guarantor charged ${ghs(guarantorCharged)}` : ''}. ${finalOutstanding > 0 ? `${ghs(finalOutstanding)} debt remains and must be repaid.` : 'Debt fully covered.'}`)
  await notify(supa, member.user_id, 'forfeit', 'Default recorded',
    `You owed ${ghs(owed)} in "${group.name}". ${seized > 0 ? `${ghs(seized)} was taken from your collateral. ` : ''}${guarantorCharged > 0 ? `Your guarantor was charged ${ghs(guarantorCharged)}. ` : ''}${finalOutstanding > 0 ? `${ghs(finalOutstanding)} remains as a debt — repay it in the app to clear your flag and join new groups.` : 'The debt is fully covered.'}`,
    `/groups/${group.id}`)
  await audit(supa, o.actorId ?? null, 'default_applied', {
    targetType: 'group_member', targetId: member.id, groupId: group.id,
    detail: { owed, seized, guarantorCharged, outstanding: finalOutstanding, kind: o.kind },
    reason: o.reason,
  })
  return { debt: freshDebt ?? debt, seized, guarantorCharged, outstanding: finalOutstanding, replay: false }
}

/**
 * Refund remaining collateral by real Paystack transfer.
 * Idempotent: deterministic reference COLREF-{memberId} (+ suffix per
 * top-up epoch via seized/refunded totals in metadata check).
 */
export async function refundCollateral(supa: Supa, o: {
  group: any; member: any; reason: string
}): Promise<{ status: 'sent' | 'pending' | 'none' | 'failed'; amount: number; detail: string }> {
  const { group, member } = o
  const amount = round2(Number(member.collateral_balance ?? 0))
  if (amount <= 0) return { status: 'none', amount: 0, detail: 'No collateral balance to refund' }
  const owed = await openDebtTotal(supa, member.user_id)
  if (owed > 0) return { status: 'pending', amount, detail: `Held against open debt of ${ghs(owed)}` }

  const epoch = round2(Number(member.collateral_refunded_total ?? 0) + Number(member.collateral_seized_total ?? 0))
  const reference = `COLREF-${member.id}-${Math.round(epoch * 100)}-${Math.round(amount * 100)}`
  const { data: existing } = await supa.from('transactions')
    .select('*').eq('provider_reference', reference).maybeSingle()
  if (existing && ['pending', 'processing', 'success'].includes(existing.status))
    return { status: existing.status === 'success' ? 'sent' : 'pending', amount: Number(existing.amount), detail: 'Refund already in progress or sent' }

  const { data: pm } = await supa.from('payment_methods').select('*')
    .eq('user_id', member.user_id)
    .order('is_default', { ascending: false }).order('created_at', { ascending: true })
    .limit(1).maybeSingle()
  if (!pm) {
    await notify(supa, member.user_id, 'system', 'Collateral refund pending',
      `Your ${ghs(amount)} collateral from "${group.name}" is ready to refund, but you have no payment method saved. Add a MoMo method in your profile so it can be sent.`)
    return { status: 'pending', amount, detail: 'No payment method on file' }
  }
  const hold = await payoutHoldCheck(supa, { userId: member.user_id, groupId: group.id, pm })
  if (hold) return { status: 'pending', amount, detail: hold }

  let tx = existing
  if (!tx) {
    const { data, error } = await supa.from('transactions').insert({
      user_id: member.user_id, group_id: group.id, type: 'refund', status: 'pending',
      amount, currency: 'GHS', provider: pm.provider, provider_reference: reference,
      description: `Collateral refund — ${group.name}`,
      metadata: { kind: 'collateral_refund', memberId: member.id, reason: o.reason },
    }).select().single()
    if (error || !data) return { status: 'failed', amount, detail: 'Failed to record refund' }
    tx = data
  } else {
    await supa.from('transactions').update({ status: 'pending', amount, failed_at: null }).eq('id', tx.id)
  }
  // Reserve the balance atomically first: a concurrent refund/seize
  // cannot draw the same collateral twice. Failure restores it.
  const { data: reserved } = await supa.from('group_members')
    .update({ collateral_balance: 0, collateral_paid: false,
      collateral_refunded_total: round2(Number(member.collateral_refunded_total ?? 0) + amount) })
    .eq('id', member.id).eq('collateral_balance', amount).select('id').maybeSingle()
  if (!reserved) return { status: 'pending', amount, detail: 'Collateral balance changed; refund will be retried' }
  const restore = async () => {
    await supa.from('group_members').update({
      collateral_balance: amount, collateral_paid: true,
      collateral_refunded_total: round2(Number(member.collateral_refunded_total ?? 0)),
    }).eq('id', member.id)
  }
  try {
    const balance = await Paystack.getBalance()
    if (balance < amount) { await restore(); return { status: 'pending', amount, detail: 'Platform balance is short; refund held, not sent' } }
    const { data: u } = await supa.from('users').select('name').eq('id', member.user_id).maybeSingle()
    const recipient = await ensureTransferRecipient(supa, pm, u?.name ?? 'Susu Member')
    await Paystack.initiateTransfer({
      amount, recipient, reference,
      reason: `eSusu collateral refund — ${group.name}`,
    })
  } catch (e) {
    if (e instanceof PaystackError && e.ambiguous)
      return { status: 'pending', amount, detail: 'Refund transfer unconfirmed; webhook will settle it' }
    await supa.from('transactions').update({ status: 'failed', failed_at: new Date().toISOString() }).eq('id', tx.id)
    await restore()
    return { status: 'failed', amount, detail: e instanceof Error ? e.message : 'Refund transfer failed' }
  }
  // Balance already reserved above; webhook confirms arrival.
  await groupLog(supa, group.id, null, 'info', `Collateral refund of ${ghs(amount)} sent to a member (${o.reason}).`)
  return { status: 'sent', amount, detail: 'Refund transfer initiated' }
}

/**
 * Fraud gate before any payout/withdrawal/refund transfer.
 * Returns a plain-language hold reason, or null to proceed.
 * Admin cannot waive these; an admin can only release a specific
 * hold after review (audit-logged).
 */
export async function payoutHoldCheck(supa: Supa, o: {
  userId: string; groupId?: string; pm: any
}): Promise<string | null> {
  const { data: u } = await supa.from('users')
    .select('id,name,phone,verification_status,fraud_hold,fraud_hold_reason,id_number_hash,account_frozen,account_frozen_reason')
    .eq('id', o.userId).maybeSingle()
  if (!u) return 'Account not found. Contact support via the Support page.'
  if (u.fraud_hold)
    return `Payout on hold: ${u.fraud_hold_reason ?? 'account under review'}. Contact support via the Support page.`
  if (u.account_frozen)
    return `Payout on hold: this account is frozen${u.account_frozen_reason ? ` (${u.account_frozen_reason})` : ''} pending a support/dispute review. Contact support via the Support page.`
  // Platform rule, no admin override, family groups included.
  if (u.verification_status !== 'verified')
    return 'Payout on hold: no verified ID, no payout. Verify your ID in your profile first — this is a platform rule no group admin can switch off. Contact support via the Support page if your ID is stuck in review.'

  const hold = async (reason: string, detail: string, sourceKey: string) => {
    const { data: released } = await supa.from('payout_holds').select('id')
      .eq('source_key', sourceKey).eq('status', 'released').limit(1).maybeSingle()
    if (released) return null // admin already reviewed this exact hold
    // Partial unique index (open holds only); insert, ignore dupes.
    await supa.from('payout_holds').insert(
      { user_id: o.userId, group_id: o.groupId ?? null, payment_method_id: o.pm?.id ?? null, reason, detail, source_key: sourceKey })
    // Re-open check: a released hold with same key must not re-block.
    const { data: open } = await supa.from('payout_holds').select('id')
      .eq('source_key', sourceKey).eq('status', 'open').maybeSingle()
    if (!open) return null
    await flagFraud(supa, reason, detail, { userId: o.userId, groupId: o.groupId, sourceKey: `flag:${sourceKey}` })
    await notify(supa, o.userId, 'system', 'Payout on hold',
      `${detail} This is a fraud-prevention check, not a silent block — contact support via the Support page to resolve it.`)
    return `${detail} Payout is on hold for admin review. Contact support via the Support page.`
  }

  // MoMo number must match the verified account phone.
  if (o.pm?.type === 'momo') {
    const pmPhone = normalizeAnyPhone(String(o.pm.number))
    const userPhone = u.phone ? normalizeAnyPhone(String(u.phone)) : null
    if (!userPhone)
      return hold('no_verified_phone', 'No verified phone number is linked to this account, so the payout number cannot be checked.',
        `hold:nophone:${o.userId}`)
    if (pmPhone && pmPhone !== userPhone)
      return hold('payout_number_mismatch',
        'The payout MoMo number does not match the verified phone number on this account.',
        `hold:mismatch:${o.userId}:${o.pm.id}`)
    // Name-match via Paystack resolve where it allows.
    const local = toGhanaLocalAccount(String(o.pm.number))
    const bankCode = MOMO_TRANSFER_CODES[o.pm.provider]
    if (local && bankCode) {
      try {
        const resolved = await Paystack.resolveAccount({ accountNumber: local, bankCode })
        const accountName = resolved?.account_name
        if (accountName && u.name && !namesMatch(accountName, u.name))
          return hold('payout_name_mismatch',
            `The MoMo account name (${accountName}) does not match the name on this account (${u.name}).`,
            `hold:name:${o.userId}:${o.pm.id}`)
      } catch {
        // Resolve unavailable: flag for admin, do not silently block
        // or silently pass — the phone match above already held.
        await flagFraud(supa, 'resolve_unavailable',
          'Paystack account-name resolve failed during payout check; phone match passed.',
          { userId: o.userId, groupId: o.groupId, sourceKey: `flag:resolve:${o.userId}:${o.pm.id}:${new Date().toISOString().split('T')[0]}` })
      }
    }
  }
  return null
}

/** Collector gates: rules re-acceptance, guarantor, cooling, velocity. */
export async function collectorGate(supa: Supa, o: {
  group: any; member: any; memberCount: number
}): Promise<string | null> {
  const { group, member } = o
  if (group.frozen)
    return `This group is frozen${group.frozen_reason ? `: ${group.frozen_reason}` : ''}. No payout or withdrawal until support resolves it. Contact support via the Support page.`
  const owedElsewhere = await openDebtTotal(supa, member.user_id)
  if (owedElsewhere > 0)
    return `You have an unpaid susu debt of ${ghs(owedElsewhere)}. Repay it before collecting or withdrawing in any group.`
  if ((member.rules_version_accepted ?? 0) < requiredRulesVersion(group))
    return `The group rules changed (version ${requiredRulesVersion(group)}). Read and accept the new rules in the group before collecting.`
  const { data: u } = await supa.from('users')
    .select('trust_score,total_payments,rounds_completed,created_at,verification_status')
    .eq('id', member.user_id).maybeSingle()
  const profile = {
    trustScore: u?.trust_score, totalPayments: u?.total_payments,
    roundsCompleted: u?.rounds_completed, createdAt: u?.created_at,
    verificationStatus: u?.verification_status,
  }
  const { data: guar } = await supa.from('group_guarantors').select('id,status')
    .eq('group_id', group.id).eq('member_id', member.id)
    .in('status', ['accepted', 'charged']).maybeSingle()
  const guarantorOn = group.guarantor_required !== false && group.trusted_circle !== true
  if (guarantorOn && needsGuarantor(member.position, o.memberCount, profile) && !guar)
    return 'Collecting early with a new or low-trust record needs an accepted guarantor. Ask a verified member of this group to guarantee you in the group screen before collecting.'
  if (group.trusted_circle === true) {
    const pot = round2(Number(group.amount) * Math.max(0, o.memberCount - 1))
    if (pot > TRUSTED_POT_CAP && !isProven(profile))
      return `Trusted/family circle pot cap: pots over ${ghs(TRUSTED_POT_CAP)} wait until the collector is verified and proven. This pot is ${ghs(pot)}.`
  }
  const cool = coolingHold(profile, !!guar)
  if (cool) return cool
  return null
}

export { genRef }

/** CAS lock on a round: withdraw and complete-round both take it, so
 *  they can never draw the same pot concurrently. Returns new version. */
export async function claimRoundLock(supa: Supa, roundId: string): Promise<number | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: round } = await supa.from('rounds')
      .select('lock_version,status').eq('id', roundId).maybeSingle()
    if (!round || round.status !== 'open') return null
    const v = Number(round.lock_version ?? 0)
    const { data: claimed } = await supa.from('rounds')
      .update({ lock_version: v + 1 }).eq('id', roundId)
      .eq('lock_version', v).eq('status', 'open').select('lock_version').maybeSingle()
    if (claimed) return v + 1
  }
  return null
}

/** Settle a payout ONLY on confirmed transfer success: round ->
 *  paid_out, collector marked, commission booked, ledger written,
 *  next round advanced. Idempotent via metadata.settled CAS. */
export async function settlePayout(supa: Supa, tx: any): Promise<boolean> {
  const meta = (tx.metadata as any) ?? {}
  if (meta.settled) return false
  const { data: claimed } = await supa.from('transactions')
    .update({ metadata: { ...meta, settled: true } })
    .eq('id', tx.id).eq('status', 'success').select('id').maybeSingle()
  if (!claimed) return false
  const commission = round2(Number(meta.commission ?? 0))
  if (tx.round_id) {
    await supa.from('rounds').update({
      status: 'paid_out', payout_date: new Date().toISOString().split('T')[0],
    }).eq('id', tx.round_id).in('status', ['open', 'payout_pending'])
  }
  if (meta.memberId)
    await supa.from('group_members').update({ has_collected: true }).eq('id', meta.memberId)
  const { data: u } = await supa.from('users')
    .select('rounds_completed,total_collected').eq('id', tx.user_id).maybeSingle()
  if (u) await supa.from('users').update({
    rounds_completed: (u.rounds_completed ?? 0) + 1,
    total_collected: round2(Number(u.total_collected ?? 0) + Number(tx.amount)),
  }).eq('id', tx.user_id)
  if (commission > 0) {
    const { data: existingRev } = await supa.from('platform_revenue').select('id')
      .eq('source_tx_id', tx.id).maybeSingle()
    if (!existingRev) await supa.from('platform_revenue').insert({
      type: 'commission', amount: commission, source_user_id: tx.user_id,
      source_group_id: tx.group_id, source_tx_id: tx.id,
      metadata: { roundId: tx.round_id, roundNumber: meta.roundNumber },
    })
  }
  await recordLedger(supa, {
    sourceKey: `payout:${tx.provider_reference}`, transactionId: tx.id,
    groupId: tx.group_id, userId: tx.user_id, memo: 'Round payout settled',
    entries: [
      ...cashOutEntries(Number(tx.amount), 'member_pot_liability'),
      ...(commission > 0 ? [
        { account: 'member_pot_liability', debit: commission },
        { account: 'platform_revenue', credit: commission },
      ] : []),
    ],
  }).catch(e => console.error('[ledger payout]', e))
  if (tx.group_id) {
    await supa.rpc('advance_to_next_round', { p_group_id: tx.group_id })
    const { data: after } = await supa.from('groups').select('*').eq('id', tx.group_id).maybeSingle()
    if (after?.cycle_status === 'complete') {
      const { data: members } = await supa.from('group_members').select('*')
        .eq('group_id', tx.group_id).in('status', ['active', 'exited'])
      for (const m of members ?? []) {
        if (Number(m.collateral_balance ?? 0) > 0 && !m.default_flag)
          await refundCollateral(supa, { group: after, member: m, reason: 'cycle complete' })
            .catch(e => console.error('[collateral refund]', e))
      }
    }
  }
  return true
}

/** Transfer failed/reversed: reopen a payout_pending round so the
 *  collector is never stranded unpaid; restore collateral refunds;
 *  a reversal AFTER success becomes a recorded debt + fraud flag. */
export async function failTransfer(supa: Supa, tx: any, reversedAfterSuccess = false): Promise<void> {
  const meta = (tx.metadata as any) ?? {}
  if (tx.type === 'payout' && tx.round_id && !reversedAfterSuccess) {
    await supa.from('rounds').update({ status: 'open', payout_date: null })
      .eq('id', tx.round_id).eq('status', 'payout_pending')
  }
  if (reversedAfterSuccess && ['payout', 'withdrawal', 'refund'].includes(tx.type)) {
    await supa.from('member_debts').insert({
      group_id: tx.group_id, member_id: meta.memberId ?? null, user_id: tx.user_id,
      kind: 'correction', principal: Number(tx.amount),
      reason: `Transfer ${tx.provider_reference} reversed after success; amount must be repaid or re-sent by support`,
      source_key: `reversal:${tx.provider_reference}`,
    }).then(() => null, () => null)
    await flagFraud(supa, 'transfer_reversed_after_success',
      `Transfer ${tx.provider_reference} (${ghs(Number(tx.amount))}) reversed after success.`,
      { userId: tx.user_id, groupId: tx.group_id ?? undefined, sourceKey: `flag:reversal:${tx.provider_reference}` })
    if (tx.group_id) await supa.from('groups')
      .update({ frozen: true, frozen_reason: 'A payout transfer was reversed after success; support review required' })
      .eq('id', tx.group_id)
  }
  if (tx.type === 'refund' && meta.kind === 'collateral_refund' && meta.memberId && !reversedAfterSuccess) {
    const { data: m } = await supa.from('group_members')
      .select('collateral_balance,collateral_refunded_total').eq('id', meta.memberId).maybeSingle()
    if (m) await supa.from('group_members').update({
      collateral_balance: round2(Number(m.collateral_balance ?? 0) + Number(tx.amount)),
      collateral_refunded_total: Math.max(0, round2(Number(m.collateral_refunded_total ?? 0) - Number(tx.amount))),
      collateral_paid: true,
    }).eq('id', meta.memberId)
  }
  await notify(supa, tx.user_id, 'payment', '❌ Transfer Failed',
    `Your ${tx.type} of ${ghs(Number(tx.amount))} could not be completed${tx.type === 'payout' ? ' — the round has been reopened and no money was lost from the pot' : ''}. Contact support via the Support page if this repeats.`)
}
