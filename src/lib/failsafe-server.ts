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
  needsGuarantor, guarantorCap, CURRENT_RULES_VERSION, groupRulesSnapshot, isProven, TRUSTED_POT_CAP, TRANSFER_FEE_GHS,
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


/** Fetch-then-CAS loop: build(row) returns the patch, or null to
 *  skip. The update only lands if guardField still equals the value
 *  just read, so concurrent increments never overwrite each other. */
export async function casRow(supa: Supa, table: string, id: string, guardField: string,
  build: (row: any) => Record<string, unknown> | null,
): Promise<{ row: any; applied: boolean; before: any } | null> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data: row } = await supa.from(table).select('*').eq('id', id).maybeSingle()
    if (!row) return null
    const patch = build(row)
    if (!patch) return { row, applied: false, before: row }
    const { data: claimed } = await supa.from(table).update(patch)
      .eq('id', id).eq(guardField, row[guardField]).select('*').maybeSingle()
    if (claimed) return { row: claimed, applied: true, before: row }
  }
  throw new Error(`CAS contention on ${table}.${guardField} (${id})`)
}

/** Merge into transaction metadata from the FRESHEST row, never a
 *  stale snapshot (a stale spread used to erase appliedAmount etc). */
export async function patchTxMetadata(supa: Supa, txId: string, patch: Record<string, unknown>) {
  const { data: fresh } = await supa.from('transactions').select('metadata').eq('id', txId).maybeSingle()
  const merged = { ...((fresh?.metadata as any) ?? {}), ...patch }
  await supa.from('transactions').update({ metadata: merged }).eq('id', txId)
  return merged
}

/** True CAS claim of a metadata flag: the conditional update only
 *  lands while metadata->>flag is still null, so exactly one caller
 *  wins even across processes. Flags must never be set to false. */
export async function claimTxMetaFlag(supa: Supa, txId: string, flag: string,
  extra: Record<string, unknown> = {}): Promise<boolean> {
  const { data: fresh } = await supa.from('transactions').select('metadata,status').eq('id', txId).maybeSingle()
  if (!fresh) return false
  const meta = (fresh.metadata as any) ?? {}
  if (meta[flag]) return false
  const { data: claimed } = await supa.from('transactions')
    .update({ metadata: { ...meta, ...extra, [flag]: true } })
    .eq('id', txId).filter(`metadata->>${flag}`, 'is', null)
    .select('id').maybeSingle()
  return !!claimed
}

/** Reconcile a member's collateral balance with seizure rows: if a
 *  seizure was recorded but the balance deduction crashed before
 *  landing, deduct the missing difference now (CAS loop). */
async function reconcileSeizures(supa: Supa, memberId: string): Promise<void> {
  const { data: rows } = await supa.from('collateral_seizures').select('amount').eq('member_id', memberId)
  const seizedSum = round2((rows ?? []).reduce((s: number, r: any) => s + Number(r.amount), 0))
  if (seizedSum <= 0) return
  await casRow(supa, 'group_members', memberId, 'collateral_balance', (row) => {
    const missing = round2(seizedSum - Number(row.collateral_seized_total ?? 0))
    if (missing <= 0) return null
    const deduct = Math.min(missing, round2(Number(row.collateral_balance ?? 0)))
    if (deduct <= 0) return null
    const balance = round2(Number(row.collateral_balance ?? 0) - deduct)
    return {
      collateral_balance: balance,
      collateral_seized_total: round2(Number(row.collateral_seized_total ?? 0) + deduct),
      collateral_paid: balance > 0 ? row.collateral_paid : false,
    }
  })
}

/** Allocate seized cash to a shorted contribution exactly once:
 *  the marker transaction's metadata flag is CAS-claimed first, so a
 *  replay never allocates the same seizure twice. */
async function allocateSeizure(supa: Supa, markerRef: string, contributionId: string, amount: number) {
  if (amount <= 0) return
  const { data: marker } = await supa.from('transactions').select('id')
    .eq('provider_reference', markerRef).maybeSingle()
  if (!marker) return
  if (!(await claimTxMetaFlag(supa, marker.id, 'seizureAllocated'))) return
  await casRow(supa, 'round_contributions', contributionId, 'amount_paid', (row) => {
    const newPaid = Math.min(Number(row.amount_due), round2(Number(row.amount_paid) + amount))
    const appliedCash = round2(newPaid - Number(row.amount_paid))
    if (appliedCash <= 0) return null
    return { amount_paid: newPaid, cash_paid: round2(Number(row.cash_paid ?? 0) + appliedCash) }
  })
  const { data: contrib } = await supa.from('round_contributions')
    .select('round_id').eq('id', contributionId).maybeSingle()
  if (contrib) {
    const { data: contribs } = await supa.from('round_contributions')
      .select('cash_paid').eq('round_id', contrib.round_id)
    await supa.from('rounds').update({
      total_collected: round2((contribs ?? []).reduce((s: number, c: any) => s + Number(c.cash_paid ?? 0), 0)),
    }).eq('id', contrib.round_id)
  }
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
 * to cap, flag + notify. Idempotent on sourceKey AND resumable: a
 * replay after a crash at any step finishes the remaining steps
 * instead of returning early. Every balance move is a CAS loop.
 */
export async function applyDefault(supa: Supa, o: {
  group: any; member: any; owed: number; kind: 'default' | 'exit' | 'correction'
  reason: string; sourceKey: string; actorId?: string | null
  contributionId?: string | null
}): Promise<{ debt: any; seized: number; guarantorCharged: number; outstanding: number; replay: boolean }> {
  const { group, member } = o
  const owed = round2(o.owed)
  let didWork = false
  let seizeInserted = false
  const { data: existing } = await supa.from('member_debts')
    .select('*').eq('source_key', o.sourceKey).maybeSingle()
  let debt = existing
  if (!debt) {
    const { data: created, error } = await supa.from('member_debts').insert({
      group_id: group.id, member_id: member.id, user_id: member.user_id,
      kind: o.kind, principal: owed, reason: o.reason, source_key: o.sourceKey,
    }).select().single()
    if (created) { debt = created; didWork = true }
    else {
      // Concurrent creator won the unique source_key: adopt its row.
      const { data: raced } = await supa.from('member_debts')
        .select('*').eq('source_key', o.sourceKey).maybeSingle()
      if (!raced) throw new Error(`Failed to record debt: ${error?.message ?? 'unknown'}`)
      debt = raced
    }
  }
  const replay = !!existing

  // ── Seize collateral (only what's owed) ──
  const seizeRef = `SEIZE-${createHash('sha256').update(o.sourceKey).digest('hex').slice(0, 24)}`
  let { data: seizeRow } = await supa.from('collateral_seizures')
    .select('*').eq('idempotency_key', `seize:${o.sourceKey}`).maybeSingle()
  if (!seizeRow) {
    const { data: freshMember } = await supa.from('group_members')
      .select('collateral_balance').eq('id', member.id).maybeSingle()
    const { data: freshDebt0 } = await supa.from('member_debts').select('*').eq('id', debt.id).maybeSingle()
    const outstanding0 = freshDebt0 ? debtOutstanding(freshDebt0) : owed
    const { seized: want, remainderCollateral } = seizeMath(outstanding0, Number(freshMember?.collateral_balance ?? 0))
    if (want > 0) {
      const { data: inserted, error: seizeErr } = await supa.from('collateral_seizures').insert({
        group_id: group.id, member_id: member.id, user_id: member.user_id, debt_id: debt.id,
        amount: want, owed_before: owed,
        collateral_before: round2(Number(freshMember?.collateral_balance ?? 0)),
        remainder: remainderCollateral, reason: o.reason,
        idempotency_key: `seize:${o.sourceKey}`,
      }).select().single()
      if (inserted) { seizeRow = inserted; didWork = true; seizeInserted = true }
      else {
        const { data: raced } = await supa.from('collateral_seizures')
          .select('*').eq('idempotency_key', `seize:${o.sourceKey}`).maybeSingle()
        if (!raced) throw new Error(`Collateral seizure failed: ${seizeErr?.message}`)
        seizeRow = raced
      }
    }
  }
  const seized = round2(Number(seizeRow?.amount ?? 0))
  if (seizeRow) {
    // Balance deduction (resumes if it crashed), debt offset, marker.
    await reconcileSeizures(supa, member.id)
    await casRow(supa, 'member_debts', debt.id, 'seized_offset', (row) =>
      Number(row.seized_offset) >= seized ? null : { seized_offset: seized })
    const { data: marker } = await supa.from('transactions').select('id')
      .eq('provider_reference', seizeRef).maybeSingle()
    if (!marker) {
      await supa.from('transactions').insert({
        user_id: member.user_id, group_id: group.id, type: 'collateral_seize',
        status: 'success', amount: seized, currency: 'GHS', provider: 'ledger',
        provider_reference: seizeRef,
        description: `Collateral applied to debt — ${group.name}`,
        metadata: { debtId: debt.id, memberId: member.id, reason: o.reason },
        confirmed_at: new Date().toISOString(),
      }).then(() => null, () => null) // unique reference: loser is fine
    }
    // Allocate only on the call that created the seizure row: a
    // replay cannot tell a legacy allocation from a missing one,
    // and double-allocating cash is worse than a short pot.
    if (o.contributionId && seizeInserted) await allocateSeizure(supa, seizeRef, o.contributionId, seized)
  }

  // ── Charge guarantor up to cap (resumable) ──
  let guarantorCharged = 0
  const { data: debtNow } = await supa.from('member_debts').select('*').eq('id', debt.id).maybeSingle()
  let outstanding = debtNow ? debtOutstanding(debtNow) : round2(owed - seized)
  const { data: existingGDebt } = await supa.from('member_debts')
    .select('*').eq('source_key', `guarantor:${o.sourceKey}`).maybeSingle()
  if (outstanding > 0 || existingGDebt) {
    const { data: guar } = await supa.from('group_guarantors').select('*')
      .eq('group_id', group.id).eq('member_id', member.id)
      .in('status', ['accepted', 'charged']).maybeSingle()
    if (guar) {
      let gDebt = existingGDebt
      if (!gDebt && outstanding > 0) {
        const charge = guarantorCharge(outstanding, Number(guar.cap_amount), Number(guar.charged_amount))
        if (charge > 0) {
          const { data: gMember } = await supa.from('group_members')
            .select('collateral_balance').eq('id', guar.guarantor_member_id).maybeSingle()
          const gSeize = seizeMath(charge, Number(gMember?.collateral_balance ?? 0))
          const { data: created, error: gDebtErr } = await supa.from('member_debts').insert({
            group_id: group.id, member_id: guar.guarantor_member_id,
            user_id: guar.guarantor_user_id, kind: 'guarantor',
            principal: charge, seized_offset: gSeize.seized,
            reason: `Guarantor charge for a default in "${group.name}" (cap ${ghs(Number(guar.cap_amount))})`,
            source_key: `guarantor:${o.sourceKey}`,
          }).select().single()
          if (created) { gDebt = created; didWork = true }
          else {
            const { data: raced } = await supa.from('member_debts')
              .select('*').eq('source_key', `guarantor:${o.sourceKey}`).maybeSingle()
            if (!raced) throw new Error(`Guarantor charge failed: ${gDebtErr?.message ?? 'unknown'}`)
            gDebt = raced
          }
        }
      }
      if (gDebt) {
        guarantorCharged = round2(Number(gDebt.principal))
        // Marker transaction: legitimate record + CAS-flag claim gate
        // for the steps below, so replays resume without doubling.
        const guarRef = `GUAR-${createHash('sha256').update(o.sourceKey).digest('hex').slice(0, 24)}`
        let { data: marker } = await supa.from('transactions').select('*')
          .eq('provider_reference', guarRef).maybeSingle()
        if (!marker) {
          const { data: created } = await supa.from('transactions').insert({
            user_id: guar.guarantor_user_id, group_id: group.id, type: 'guarantor_charge',
            status: 'success', amount: guarantorCharged, currency: 'GHS', provider: 'ledger',
            provider_reference: guarRef,
            description: `Guarantor charge — ${group.name}`,
            metadata: { debtId: gDebt.id, coveredDebtId: debt.id, memberId: guar.guarantor_member_id },
            confirmed_at: new Date().toISOString(),
          }).select().single()
          marker = created ?? (await supa.from('transactions').select('*')
            .eq('provider_reference', guarRef).maybeSingle()).data
        }
        // Guarantor collateral seizure row + balance reconciliation.
        const gSeizedWanted = round2(Number(gDebt.seized_offset ?? 0))
        if (gSeizedWanted > 0) {
          const { data: gSeizeRow } = await supa.from('collateral_seizures')
            .select('id').eq('idempotency_key', `seize:guarantor:${o.sourceKey}`).maybeSingle()
          if (!gSeizeRow) {
            const { data: gMember } = await supa.from('group_members')
              .select('collateral_balance').eq('id', guar.guarantor_member_id).maybeSingle()
            await supa.from('collateral_seizures').insert({
              group_id: group.id, member_id: guar.guarantor_member_id, user_id: guar.guarantor_user_id,
              debt_id: gDebt.id, amount: gSeizedWanted, owed_before: guarantorCharged,
              collateral_before: round2(Number(gMember?.collateral_balance ?? 0)),
              remainder: Math.max(0, round2(Number(gMember?.collateral_balance ?? 0) - gSeizedWanted)),
              reason: 'Guarantor collateral applied',
              idempotency_key: `seize:guarantor:${o.sourceKey}`,
            }).then(() => null, () => null)
          }
          await reconcileSeizures(supa, guar.guarantor_member_id)
          if (o.contributionId && !existingGDebt) await allocateSeizure(supa, guarRef, o.contributionId, gSeizedWanted)
        }
        // Legacy guard: a guarantor debt older than 10 minutes with
        // no marker predates marker tracking — its cap/repaid steps
        // were already applied by the old code. Pre-mark them so a
        // replay never charges the cap or shrinks the debt twice.
        if (marker && existingGDebt && !(marker.metadata as any)?.capApplied
            && Date.now() - new Date(existingGDebt.created_at).getTime() > 10 * 60 * 1000)
          await patchTxMetadata(supa, marker.id,
            { capApplied: true, coveredApplied: true, guarantorNotified: true })
        if (marker && await claimTxMetaFlag(supa, marker.id, 'capApplied')) {
          didWork = true
          // CAS on charged_amount: concurrent charges for other
          // defaults re-read and add on top, never overwrite.
          await casRow(supa, 'group_guarantors', guar.id, 'charged_amount', (row) => ({
            charged_amount: round2(Number(row.charged_amount) + guarantorCharged),
            status: 'charged', updated_at: new Date().toISOString(),
          }))
        }
        if (marker && await claimTxMetaFlag(supa, marker.id, 'coveredApplied')) {
          didWork = true
          // The covered debt shrinks by what the guarantor now carries.
          await casRow(supa, 'member_debts', debt.id, 'repaid', (row) => ({
            repaid: round2(Number(row.repaid ?? 0) + guarantorCharged),
          }))
        }
        if (marker && await claimTxMetaFlag(supa, marker.id, 'guarantorNotified')) {
          const gDebtOutstanding = debtOutstanding(gDebt)
          await notify(supa, guar.guarantor_user_id, 'forfeit', 'Guarantor charge',
            `A member you guaranteed in "${group.name}" defaulted. ${ghs(guarantorCharged)} of your ${ghs(Number(guar.cap_amount))} guarantee has been charged${gSeizedWanted > 0 ? ` (${ghs(gSeizedWanted)} from your collateral)` : ''}. ${gDebtOutstanding > 0 ? `${ghs(gDebtOutstanding)} remains as a debt to repay in the app.` : 'Nothing further is owed by you on this charge.'}`,
            `/groups/${group.id}`)
          await groupLog(supa, group.id, o.actorId ?? null, 'forfeit',
            `Guarantor charged ${ghs(guarantorCharged)} (cap ${ghs(Number(guar.cap_amount))}) for a member default.`)
        }
      }
    }
  }

  // ── Flag, trust hit, notify (all replay-safe) ──
  const { data: freshDebt } = await supa.from('member_debts').select('*').eq('id', debt.id).maybeSingle()
  const finalOutstanding = freshDebt ? debtOutstanding(freshDebt) : outstanding
  if (finalOutstanding <= 0 && freshDebt?.status !== 'cleared') {
    await supa.from('member_debts')
      .update({ status: 'cleared', cleared_at: new Date().toISOString() })
      .eq('id', debt.id).eq('status', 'open')
  }
  // Member debt mirror = sum of this member's open debts (idempotent
  // recompute, never += on replay).
  const { data: memberDebts } = await supa.from('member_debts')
    .select('principal,seized_offset,repaid').eq('member_id', member.id).eq('status', 'open')
  const memberDebtTotal = round2((memberDebts ?? [])
    .reduce((s: number, d: any) => s + debtOutstanding(d), 0))
  // Only the caller that flips default_flag false->true counts the
  // default against the user; replays see it already set.
  const { data: flagClaimed } = await supa.from('group_members').update({
    default_flag: true, defaulted_at: new Date().toISOString(), debt: memberDebtTotal,
  }).eq('id', member.id).eq('default_flag', false).select('id').maybeSingle()
  if (!flagClaimed)
    await supa.from('group_members').update({ debt: memberDebtTotal }).eq('id', member.id)
  const { data: u } = await supa.from('users').select('default_count,name').eq('id', member.user_id).maybeSingle()
  if (flagClaimed) {
    didWork = true
    await casRow(supa, 'users', member.user_id, 'default_count', (row) => ({
      default_count: (row.default_count ?? 0) + 1,
    }))
  }
  await supa.rpc('recalculate_trust_score', { p_user_id: member.user_id })

  if (didWork) {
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
  }
  return { debt: freshDebt ?? debt, seized, guarantorCharged, outstanding: finalOutstanding, replay }
}

/**
 * Refund remaining collateral by real Paystack transfer.
 * Idempotent: deterministic reference COLREF-{memberId} (+ suffix per
 * top-up epoch via seized/refunded totals in metadata check).
 */
export async function refundCollateral(supa: Supa, o: {
  group: any; member: any; reason: string
}): Promise<{ status: 'sent' | 'pending' | 'none' | 'failed'; amount: number; detail: string }> {
  const { group } = o
  // Always work from the freshest member row: callers pass snapshots.
  const { data: freshMember } = await supa.from('group_members').select('*').eq('id', o.member.id).maybeSingle()
  const member = freshMember ?? o.member
  const amount = round2(Number(member.collateral_balance ?? 0))
  if (amount <= 0) return { status: 'none', amount: 0, detail: 'No collateral balance to refund' }
  const owed = await openDebtTotal(supa, member.user_id)
  if (owed > 0) return { status: 'pending', amount, detail: `Held against open debt of ${ghs(owed)}` }

  const epoch = round2(Number(member.collateral_refunded_total ?? 0) + Number(member.collateral_seized_total ?? 0))
  const reference = `COLREF-${member.id}-${Math.round(epoch * 100)}-${Math.round(amount * 100)}`
  const { data: existing } = await supa.from('transactions')
    .select('*').eq('provider_reference', reference).maybeSingle()
  if (existing?.status === 'success')
    return { status: 'sent', amount: Number(existing.amount), detail: 'Refund already sent' }
  // Resumable dedupe: a pending/failed/reversed refund whose balance
  // was never reserved (crash before reserve, or restored after a
  // reversal) is re-driven below with the same reference instead of
  // being stuck 'pending' forever. If the balance is already
  // reserved (below amount), a transfer is genuinely in flight.
  if (existing && ['pending', 'processing'].includes(existing.status)
      && amount < round2(Number(existing.amount)))
    return { status: 'pending', amount: Number(existing.amount), detail: 'Refund already in progress' }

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
  const reserveRes = await casRow(supa, 'group_members', member.id, 'collateral_balance', (row) =>
    round2(Number(row.collateral_balance ?? 0)) !== amount ? null : {
      collateral_balance: 0, collateral_paid: false,
      collateral_refunded_total: round2(Number(row.collateral_refunded_total ?? 0) + amount),
    }).catch(() => null)
  if (!reserveRes?.applied) return { status: 'pending', amount, detail: 'Collateral balance changed; refund will be retried' }
  const restore = async () => {
    // CAS increment: never overwrite a concurrent top-up/seizure.
    await casRow(supa, 'group_members', member.id, 'collateral_balance', (row) => ({
      collateral_balance: round2(Number(row.collateral_balance ?? 0) + amount),
      collateral_paid: true,
      collateral_refunded_total: Math.max(0, round2(Number(row.collateral_refunded_total ?? 0) - amount)),
    })).catch(() => null)
  }
  try {
    const balance = await Paystack.getBalance()
    if (balance < amount + TRANSFER_FEE_GHS) { await restore(); return { status: 'pending', amount, detail: 'Platform balance is short; refund held, not sent' } }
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

/** Collector gates: active, prior-round arrears, rules re-acceptance,
 *  guarantor presence + cap adequacy, cooling, velocity. */
export async function collectorGate(supa: Supa, o: {
  group: any; member: any; memberCount: number
}): Promise<string | null> {
  const { group, member } = o
  if (member.status !== 'active' || member.waitlist)
    return 'Your membership is not active, so you cannot collect or withdraw.'
  if (group.frozen)
    return `This group is frozen${group.frozen_reason ? `: ${group.frozen_reason}` : ''}. No payout or withdrawal until support resolves it. Contact support via the Support page.`
  // Skipped prior round: unpaid contributions from rounds that have
  // already passed become a recorded debt (same source key the
  // shortfall path uses, so it can never double up) and block.
  const { data: priorRounds } = await supa.from('rounds').select('id,round_number')
    .eq('group_id', group.id).lt('round_number', group.current_round)
  if ((priorRounds ?? []).length > 0) {
    const { data: priorContribs } = await supa.from('round_contributions').select('*')
      .in('round_id', (priorRounds ?? []).map((r: any) => r.id))
      .eq('member_id', member.id).eq('is_exempt', false)
    for (const c of priorContribs ?? []) {
      const unpaid = round2(Number(c.amount_due) - Number(c.amount_paid))
      const lateFee = round2(Number(c.late_fee_applied ?? 0))
      if (unpaid <= 0 && lateFee <= 0) continue
      const sourceKey = `shortfall:${c.id}`
      const { data: debtRow } = await supa.from('member_debts')
        .select('*').eq('source_key', sourceKey).maybeSingle()
      if (debtRow) {
        if (debtOutstanding(debtRow) > 0)
          return `You still owe ${ghs(debtOutstanding(debtRow))} from a previous round in this group. Repay that debt before collecting.`
        continue // debt repaid: paper arrears are settled
      }
      const owedPrior = round2(Math.max(0, unpaid) + lateFee)
      await supa.from('member_debts').insert({
        group_id: group.id, member_id: member.id, user_id: member.user_id,
        kind: 'default', principal: owedPrior,
        reason: `Unpaid contribution from a previous round in "${group.name}"`,
        source_key: sourceKey,
      }).then(() => null, () => null)
      await notify(supa, member.user_id, 'forfeit', 'Previous round unpaid',
        `You still owe ${ghs(owedPrior)} from a previous round in "${group.name}". It is recorded as a debt — repay it in the app before collecting.`,
        `/groups/${group.id}`)
      return `You still owe ${ghs(owedPrior)} from a previous round in this group. Repay that debt before collecting.`
    }
  }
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
  const { data: guar } = await supa.from('group_guarantors')
    .select('id,status,cap_amount,charged_amount')
    .eq('group_id', group.id).eq('member_id', member.id)
    .in('status', ['accepted', 'charged']).maybeSingle()
  const guarantorOn = group.guarantor_required !== false && group.trusted_circle !== true
  if (guarantorOn && needsGuarantor(member.position, o.memberCount, profile)) {
    if (!guar)
      return 'Collecting early with a new or low-trust record needs an accepted guarantor. Ask a verified member of this group to guarantee you in the group screen before collecting.'
    // Cap adequacy: remaining cover must meet what the collector
    // will still owe after collecting, or collecting is blocked.
    const owedAfterCollect = guarantorCap(Number(group.amount), member.position, o.memberCount)
    const remainingCap = round2(Number(guar.cap_amount) - Number(guar.charged_amount ?? 0))
    if (remainingCap < owedAfterCollect)
      return `Your guarantor cover (${ghs(remainingCap)} remaining) is less than the ${ghs(owedAfterCollect)} you will still owe after collecting. A guarantor covering at least ${ghs(owedAfterCollect)} is required before collecting.`
  }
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
 *  next round advanced. True CAS on metadata.settled (conditional
 *  update while the flag is null): only the winner runs the steps.
 *  Crash-resume: a later webhook/cron replay that finds settled=true
 *  but the round still payout_pending (or the group not advanced)
 *  finishes the remaining idempotent steps instead of returning. */
export async function settlePayout(supa: Supa, tx: any): Promise<boolean> {
  const { data: fresh } = await supa.from('transactions').select('*').eq('id', tx.id).maybeSingle()
  const row = fresh ?? tx
  if (row.status !== 'success') return false
  const meta = (row.metadata as any) ?? {}
  const won = meta.settled ? false
    : await claimTxMetaFlag(supa, row.id, 'settled', { settledAt: new Date().toISOString() })
  if (!won && !meta.settled) {
    // Lost the CAS race to a concurrent settler that is mid-steps.
    const { data: again } = await supa.from('transactions').select('metadata').eq('id', row.id).maybeSingle()
    if (!(again?.metadata as any)?.settled) return false
  }
  const commission = round2(Number(meta.commission ?? 0))
  // Determine whether there is anything left to finish.
  let roundRow: any = null
  if (row.round_id) {
    const { data } = await supa.from('rounds').select('status,round_number').eq('id', row.round_id).maybeSingle()
    roundRow = data
  }
  const { data: groupRow } = row.group_id
    ? await supa.from('groups').select('current_round,cycle_status').eq('id', row.group_id).maybeSingle()
    : { data: null }
  const roundNumber = Number(meta.roundNumber ?? roundRow?.round_number ?? 0)
  const needsAdvance = !!row.group_id && groupRow?.cycle_status === 'active'
    && Number(groupRow?.current_round) === roundNumber
  const incomplete = won || roundRow?.status === 'payout_pending' || roundRow?.status === 'open'
    || needsAdvance
  if (!incomplete) return false

  if (row.round_id) {
    await supa.from('rounds').update({
      status: 'paid_out', payout_date: new Date().toISOString().split('T')[0],
    }).eq('id', row.round_id).in('status', ['open', 'payout_pending'])
  }
  if (meta.memberId)
    await supa.from('group_members').update({ has_collected: true }).eq('id', meta.memberId)
  // Counters exactly once: CAS-claim the flag before incrementing,
  // and increment via CAS loop so concurrent settles cannot clobber.
  if (await claimTxMetaFlag(supa, row.id, 'countersBooked')) {
    await casRow(supa, 'users', row.user_id, 'total_collected', (u) => ({
      rounds_completed: (u.rounds_completed ?? 0) + 1,
      total_collected: round2(Number(u.total_collected ?? 0) + Number(row.amount)),
    }))
  }
  if (commission > 0) {
    const { data: existingRev } = await supa.from('platform_revenue').select('id')
      .eq('source_tx_id', row.id).maybeSingle()
    if (!existingRev) await supa.from('platform_revenue').insert({
      type: 'commission', amount: commission, source_user_id: row.user_id,
      source_group_id: row.group_id, source_tx_id: row.id,
      metadata: { roundId: row.round_id, roundNumber: meta.roundNumber },
    }).then(() => null, () => null) // unique source_tx_id: loser is fine
  }
  await recordLedger(supa, {
    sourceKey: `payout:${row.provider_reference}`, transactionId: row.id,
    groupId: row.group_id, userId: row.user_id, memo: 'Round payout settled',
    entries: [
      ...cashOutEntries(Number(row.amount), 'member_pot_liability'),
      ...(commission > 0 ? [
        { account: 'member_pot_liability', debit: commission },
        { account: 'platform_revenue', credit: commission },
      ] : []),
    ],
  }).catch(e => console.error('[ledger payout]', e))
  if (row.group_id) {
    // Advance exactly once: CAS-claim advanceClaimed. A stale claim
    // (>2 min) with the group still un-advanced means the claimer
    // crashed before the RPC, so a replay may finish it; a fresh
    // claim means another settler is in flight — do not double-advance.
    const { data: txNow } = await supa.from('transactions').select('metadata').eq('id', row.id).maybeSingle()
    const metaNow = (txNow?.metadata as any) ?? {}
    let mayAdvance = false
    if (needsAdvance) {
      if (!metaNow.advanceClaimed) {
        mayAdvance = await claimTxMetaFlag(supa, row.id, 'advanceClaimed',
          { advanceClaimedAt: new Date().toISOString() })
      } else {
        const claimedAt = metaNow.advanceClaimedAt ? new Date(metaNow.advanceClaimedAt).getTime() : 0
        mayAdvance = Date.now() - claimedAt > 2 * 60 * 1000
      }
    }
    if (mayAdvance) await supa.rpc('advance_to_next_round', { p_group_id: row.group_id })
    const { data: after } = await supa.from('groups').select('*').eq('id', row.group_id).maybeSingle()
    if (after?.cycle_status === 'complete') {
      const { data: members } = await supa.from('group_members').select('*')
        .eq('group_id', row.group_id).in('status', ['active', 'exited'])
      for (const m of members ?? []) {
        if (Number(m.collateral_balance ?? 0) > 0 && !m.default_flag)
          await refundCollateral(supa, { group: after, member: m, reason: 'cycle complete' })
            .catch(e => console.error('[collateral refund]', e))
      }
    }
  }
  return true
}

/** Settle a confirmed early withdrawal: early_withdrawals row, fee
 *  revenue, ledger, collected flag, notify. Shared by webhook and
 *  cron reconciliation so a cron-settled withdrawal books exactly
 *  what a webhook-settled one does. Idempotent throughout. */
export async function settleWithdrawal(supa: Supa, tx: any): Promise<void> {
  const meta = (tx.metadata as any) ?? {}
  if (tx.round_id && meta.memberId) {
    const { error } = await supa.from('early_withdrawals').upsert({
      round_id: tx.round_id, member_id: meta.memberId,
      transaction_id: tx.id, amount: tx.amount, note: tx.note ?? null,
    }, { onConflict: 'transaction_id' })
    if (error) throw error
  }
  if (meta.memberId) await supa.from('group_members').update({ has_collected: true }).eq('id', meta.memberId)
  const wdFee = round2(Number(meta.fee ?? 0))
  const wdNet = round2(Number(meta.netAmount ?? tx.amount))
  await recordLedger(supa, {
    sourceKey: `withdrawal:${tx.provider_reference}`, transactionId: tx.id,
    groupId: tx.group_id, userId: tx.user_id, memo: 'Early withdrawal settled (net + fee)',
    entries: [
      { account: 'member_pot_liability', debit: Number(tx.amount) },
      { account: 'paystack_cash', credit: wdNet },
      { account: 'platform_revenue', credit: wdFee },
    ],
  }).catch(e => console.error('[ledger withdrawal]', e))
  if (wdFee > 0) {
    const { data: existingRev } = await supa.from('platform_revenue').select('id').eq('source_tx_id', tx.id).maybeSingle()
    if (!existingRev) await supa.from('platform_revenue').insert({
      type: 'commission', amount: wdFee, source_user_id: tx.user_id,
      source_group_id: tx.group_id, source_tx_id: tx.id,
      metadata: { kind: 'early_withdrawal_fee', grossAmount: Number(tx.amount) },
    }).then(() => null, () => null)
  }
  if (await claimTxMetaFlag(supa, tx.id, 'notified')) {
    await supa.from('group_logs').insert({
      group_id: tx.group_id, user_id: tx.user_id, type: 'withdrawal',
      text: `Early withdrawal of GHS ${Number(tx.amount).toFixed(2)} confirmed.${tx.note ? ` Note: ${tx.note}` : ''}`,
    })
    await notify(supa, tx.user_id, 'payout', '✅ Withdrawal Sent',
      `GHS ${wdNet.toFixed(2)} has been sent to your mobile money account.`)
  }
}

/** Settle a confirmed collateral-refund transfer (ledger + notify). */
export async function settleRefundTransfer(supa: Supa, tx: any): Promise<void> {
  await recordLedger(supa, {
    sourceKey: `refund-out:${tx.provider_reference}`, transactionId: tx.id,
    groupId: tx.group_id, userId: tx.user_id, memo: 'Collateral refund settled',
    entries: cashOutEntries(Number(tx.amount), 'collateral_liability'),
  }).catch(e => console.error('[ledger refund]', e))
  if (await claimTxMetaFlag(supa, tx.id, 'notified')) {
    await notify(supa, tx.user_id, 'payment', '✅ Refund Sent',
      `GHS ${Number(tx.amount).toFixed(2)} has been refunded to your mobile money account.`)
  }
}

/** Transfer failed/reversed: reopen a payout_pending round so the
 *  collector is never stranded unpaid; reset has_collected when no
 *  other draw exists; restore collateral refunds (including after a
 *  reversal); a reversal AFTER success becomes a recorded debt for
 *  the NET amount received + fraud flag + frozen group. */
export async function failTransfer(supa: Supa, tx: any, reversedAfterSuccess = false): Promise<void> {
  const meta = (tx.metadata as any) ?? {}
  if (tx.type === 'payout' && tx.round_id && !reversedAfterSuccess) {
    await supa.from('rounds').update({ status: 'open', payout_date: null })
      .eq('id', tx.round_id).eq('status', 'payout_pending')
  }
  // Failed (never landed) draw: the member has not collected unless
  // another live/successful draw exists in this group.
  if (!reversedAfterSuccess && ['payout', 'withdrawal'].includes(tx.type) && meta.memberId) {
    const { data: otherDraws } = await supa.from('transactions').select('id')
      .eq('user_id', tx.user_id).eq('group_id', tx.group_id)
      .in('type', ['withdrawal', 'payout'])
      .in('status', ['pending', 'processing', 'success'])
      .neq('id', tx.id).limit(1)
    if ((otherDraws?.length ?? 0) === 0)
      await supa.from('group_members').update({ has_collected: false }).eq('id', meta.memberId)
  }
  if (reversedAfterSuccess && ['payout', 'withdrawal'].includes(tx.type)) {
    // Debt = net actually received (withdrawal tx.amount is gross).
    const netReceived = round2(Number(meta.netAmount ?? tx.amount))
    await supa.from('member_debts').insert({
      group_id: tx.group_id, member_id: meta.memberId ?? null, user_id: tx.user_id,
      kind: 'correction', principal: netReceived,
      reason: `Transfer ${tx.provider_reference} reversed after success; net amount received must be repaid or re-sent by support`,
      source_key: `reversal:${tx.provider_reference}`,
    }).then(() => null, () => null)
    if (meta.memberId) {
      const { data: open } = await supa.from('member_debts')
        .select('principal,seized_offset,repaid').eq('member_id', meta.memberId).eq('status', 'open')
      await supa.from('group_members').update({
        default_flag: true,
        debt: round2((open ?? []).reduce((s: number, d: any) => s + debtOutstanding(d), 0)),
      }).eq('id', meta.memberId)
    }
    await flagFraud(supa, 'transfer_reversed_after_success',
      `Transfer ${tx.provider_reference} (${ghs(netReceived)} net) reversed after success.`,
      { userId: tx.user_id, groupId: tx.group_id ?? undefined, sourceKey: `flag:reversal:${tx.provider_reference}` })
    if (tx.group_id) await supa.from('groups')
      .update({ frozen: true, frozen_reason: 'A payout transfer was reversed after success; support review required' })
      .eq('id', tx.group_id)
  }
  if (tx.type === 'refund' && meta.kind === 'collateral_refund' && meta.memberId) {
    // Failed OR reversed refund: the money is back with the platform,
    // so the member's collateral balance is restored (CAS increment,
    // never a read-modify-write overwrite). No debt: net received 0.
    if (reversedAfterSuccess)
      await flagFraud(supa, 'refund_reversed_after_success',
        `Collateral refund ${tx.provider_reference} (${ghs(Number(tx.amount))}) reversed after success; collateral balance restored.`,
        { userId: tx.user_id, groupId: tx.group_id ?? undefined, sourceKey: `flag:reversal:${tx.provider_reference}` })
    if (await claimTxMetaFlag(supa, tx.id, 'collateralRestored')) {
      await casRow(supa, 'group_members', meta.memberId, 'collateral_balance', (row) => ({
        collateral_balance: round2(Number(row.collateral_balance ?? 0) + Number(tx.amount)),
        collateral_refunded_total: Math.max(0, round2(Number(row.collateral_refunded_total ?? 0) - Number(tx.amount))),
        collateral_paid: true,
      }))
    }
  }
  await notify(supa, tx.user_id, 'payment', '❌ Transfer Failed',
    `Your ${tx.type} of ${ghs(Number(tx.amount))} could not be completed${tx.type === 'payout' && !reversedAfterSuccess ? ' — the round has been reopened and no money was lost from the pot' : ''}. Contact support via the Support page if this repeats.`)
}
