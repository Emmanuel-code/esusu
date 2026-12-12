// Pure fail-safe rules for eSusu (client-safe, unit-tested).
// Server routes enforce these; the UI only displays them.

export const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100
export const ghs = (n: number) => `GH₵${round2(n).toFixed(2)}`

export const CURRENT_RULES_VERSION = 4
export const COOLING_DAYS = 7
export const TRUSTED_POT_CAP = 2000 // GH₵, until collector verified+proven
export const PAYSTACK_FEE_PERCENT = 1.95
/** Paystack charges 1.95% of the TOTAL charged, so a flat 1.95% added
 *  on top of the base leaves the pot short. Gross-up: charge the
 *  smallest pesewa total whose net after 1.95%-of-total is >= base. */
export const PAYSTACK_NET_FACTOR = 1 - PAYSTACK_FEE_PERCENT / 100 // 0.9805
/** Paystack transfer (payout) cost per transfer, GH₵. The platform
 *  absorbs it from its platform fee / other fees: the member receives
 *  the stated net amount in full and the GH₵1 is never deducted from
 *  the member. Balance checks must therefore cover payout + this fee. */
export const TRANSFER_FEE_GHS = 1
export const EARLY_WITHDRAWAL_FEE_FLOOR_PERCENT = 1
/** Paystack collection fee passed to the member, shown before paying.
 *  Premium is all-in (platform absorbs it). Pot accounting uses the
 *  base amount only; the fee never enters the pot. */
export function chargeBreakdown(baseAmount: number, type: string): { base: number; paymentFee: number; total: number } {
  const base = round2(Math.max(0, baseAmount))
  if (type === 'premium' || base === 0) return { base, paymentFee: 0, total: base }
  const total = Math.ceil((base / PAYSTACK_NET_FACTOR) * 100 - 1e-9) / 100
  return { base, paymentFee: round2(total - base), total: round2(total) }
}
/** Platform fee % actually charged: clamped to 0–10, default 2.
 *  Display must use this so the shown % always equals the charged %. */
export function effectivePlatformFeePercent(p: number | null | undefined): number {
  const v = Number(p ?? 2)
  return Number.isFinite(v) && v >= 0 && v <= 10 ? round2(v) : 2
}
/** Late fee still payable: applied minus already paid (partial
 *  payments count; paying the contribution never waives it). */
export function lateFeeOutstanding(applied: number, alreadyPaid: number): number {
  return round2(Math.max(0, Number(applied || 0) - Number(alreadyPaid || 0)))
}
/** Early-withdrawal availability, matching the server: verified cash
 *  paid in by others + late-fee pot credit − already drawn. Manual
 *  mark-paid money never counts. */
export function withdrawAvailable(o: { cashCollected: number; lateFeeCredit?: number; alreadyDrawn: number }): number {
  return round2(Math.max(0, Number(o.cashCollected || 0) + Number(o.lateFeeCredit || 0) - Number(o.alreadyDrawn || 0)))
}
/** Platform floor: admin may set higher, never below 1%. */
export function effectiveEarlyWithdrawalFeePercent(p: number | null | undefined): number {
  const v = Number(p ?? EARLY_WITHDRAWAL_FEE_FLOOR_PERCENT)
  return round2(Math.min(10, Math.max(EARLY_WITHDRAWAL_FEE_FLOOR_PERCENT, Number.isFinite(v) ? v : EARLY_WITHDRAWAL_FEE_FLOOR_PERCENT)))
}
/** Late fee: half to the group pot, half platform revenue. */
export function lateFeeSplit(amount: number): { potShare: number; platformShare: number } {
  const platformShare = round2(Math.max(0, amount) / 2)
  return { potShare: round2(Math.max(0, amount) - platformShare), platformShare }
}
export const VELOCITY = {
  groupsJoinedPerDay: 3,
  withdrawalsPerDay: 3,
  payoutAttemptsPerDay: 5,
} as const

export interface TrustProfile {
  trustScore?: number | null
  totalPayments?: number | null
  roundsCompleted?: number | null
  createdAt?: string | null
  verificationStatus?: string | null
}

/** Proven = finished a cycle, or a real on-record payment history. */
export function isProven(p: TrustProfile): boolean {
  return (p.roundsCompleted ?? 0) >= 1 || (p.totalPayments ?? 0) >= 6
}
export function isNewOrLowTrust(p: TrustProfile): boolean {
  if (isProven(p) && (p.trustScore ?? 0) >= 65) return false
  return (p.totalPayments ?? 0) < 3 || (p.trustScore ?? 50) < 65
}

/** Early slot = first half of the rotation (round 1..ceil(n/2)). */
export function isEarlySlot(position: number, memberCount: number): boolean {
  return position >= 1 && position <= Math.ceil(memberCount / 2)
}

export function needsGuarantor(position: number, memberCount: number, p: TrustProfile): boolean {
  return isEarlySlot(position, memberCount) && isNewOrLowTrust(p)
}

/**
 * Guarantor cap: what the collector will still owe the group after
 * collecting — one contribution for every round after their own.
 */
export function guarantorCap(amount: number, position: number, memberCount: number): number {
  return round2(Math.max(0, memberCount - position) * amount)
}

/** Charge against a guarantor: never more than the cap or the debt. */
export function guarantorCharge(debtOutstanding: number, cap: number, alreadyCharged = 0): number {
  return round2(Math.max(0, Math.min(debtOutstanding, cap - alreadyCharged)))
}

export interface SeizeResult {
  seized: number
  remainderCollateral: number
  debtAfterSeize: number
}

/** Partial seize: take only what is owed, the rest stays refundable. */
export function seizeMath(owed: number, collateralBalance: number): SeizeResult {
  const seized = round2(Math.max(0, Math.min(owed, collateralBalance)))
  return {
    seized,
    remainderCollateral: round2(Math.max(0, collateralBalance - seized)),
    debtAfterSeize: round2(Math.max(0, owed - seized)),
  }
}

export interface RotationCandidate extends TrustProfile {
  memberId: string
  joinedAt?: string | null
  hasOpenDebt?: boolean
  defaultFlag?: boolean
}

/**
 * Server rotation order (holdback rule): proven, higher-trust members
 * collect first; new/unproven members collect last; anyone with an
 * open debt or a default flag goes to the very end. The group creator
 * gets no favour — they are sorted by the same rule.
 */
export function rotationOrder<T extends RotationCandidate>(members: T[]): T[] {
  const rank = (m: T): [number, number, number, string, string] => [
    m.hasOpenDebt || m.defaultFlag ? 2 : isProven(m) ? 0 : 1,
    -(m.roundsCompleted ?? 0),
    -(m.trustScore ?? 50),
    m.createdAt ?? '9999',
    m.joinedAt ?? '9999',
  ]
  return [...members].sort((a, b) => {
    const ra = rank(a), rb = rank(b)
    for (let i = 0; i < ra.length; i++) {
      if (ra[i] < rb[i]) return -1
      if (ra[i] > rb[i]) return 1
    }
    return a.memberId < b.memberId ? -1 : 1
  })
}

export const ROTATION_RULE_TEXT =
  'Collection order is set by eSusu, not by the admin: members with a proven record (a finished cycle or steady on-time payments) collect first, new members collect last, and anyone with an unpaid debt goes to the end.'

/**
 * Default definition: a member who has already collected (pot or early
 * withdrawal) and still owes a contribution after the due date plus
 * the group's grace days. Exit with debt is also a default.
 */
export function isContributionDefault(o: {
  hasCollected: boolean
  amountDue: number
  amountPaid: number
  dueDate: string
  graceDays: number
  today: string
}): boolean {
  if (!o.hasCollected) return false
  if (round2(o.amountDue - o.amountPaid) <= 0) return false
  const deadline = new Date(`${o.dueDate}T00:00:00Z`)
  deadline.setUTCDate(deadline.getUTCDate() + Math.max(0, o.graceDays))
  return o.today > deadline.toISOString().split('T')[0]
}

export function accountAgeDays(createdAt: string | null | undefined, now = Date.now()): number {
  if (!createdAt) return 0
  return Math.floor((now - new Date(createdAt).getTime()) / 86400000)
}

/** New accounts wait out a cooling period before collecting. */
export function coolingHold(p: TrustProfile, hasAcceptedGuarantor: boolean, now = Date.now()): string | null {
  if (accountAgeDays(p.createdAt, now) >= COOLING_DAYS) return null
  if (p.verificationStatus === 'verified' && hasAcceptedGuarantor) return null
  const left = COOLING_DAYS - accountAgeDays(p.createdAt, now)
  return `New-account cooling period: this account can collect in ${left} day${left === 1 ? '' : 's'} (or sooner with a verified ID and an accepted guarantor). This stops collect-and-run accounts. Contact support via the Support page if this is wrong.`
}

export function velocityExceeded(kind: keyof typeof VELOCITY, countToday: number): boolean {
  return countToday >= VELOCITY[kind]
}

const nameTokens = (s: string) =>
  s.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(t => t.length > 1)

/** Name match: at least two shared tokens, or a single-token name
 *  matching exactly. One common first name is not a match. */
export function namesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const ta = nameTokens(a), tb = new Set(nameTokens(b))
  if (!ta.length || !tb.size) return false
  const shared = ta.filter(t => tb.has(t)).length
  if (Math.min(ta.length, tb.size) === 1) return shared === 1
  return shared >= 2
}

export interface GroupRulesInput {
  name: string
  amount: number
  frequency: string
  maxMembers: number
  collateral: number
  lateFee: number
  graceDays: number
  platformFeePercent?: number | null
  payBeforeJoin?: boolean | null
  guarantorRequired?: boolean | null
  earlyWithdrawalAllowed?: boolean | null
  earlyWithdrawalFeePercent?: number | null
  newMemberCollectLast?: boolean | null
  trustedCircle?: boolean | null
  rulesVersion?: number | null
}

/** Admin-set group rule defaults for new groups. */
export const GROUP_RULE_DEFAULTS = {
  collateralMultiplier: 1, // default collateral = 1 contribution
  payBeforeJoin: true,
  guarantorRequired: true,
  earlyWithdrawalAllowed: true,
  earlyWithdrawalFeePercent: 1,
  newMemberCollectLast: true,
  lateFee: 10,
  graceDays: 5,
} as const

/**
 * Platform floor the admin cannot waive: a new/unproven member always
 * posts collateral of at least one contribution, even if the admin set
 * group collateral to 0. Proven members may use the admin's amount.
 */
export function effectiveCollateralDue(groupCollateral: number, amount: number, p: TrustProfile, trustedCircle = false): number {
  // Trusted/family circle lowers the floor, never removes it for
  // new/unproven members: at least half a contribution.
  if (isNewOrLowTrust(p)) return round2(Math.max(groupCollateral, trustedCircle ? amount / 2 : amount))
  return round2(Math.max(0, groupCollateral))
}

/** The exact group rules a member accepts before joining (snapshot). */
export function groupRulesSnapshot(g: GroupRulesInput) {
  const fee = effectivePlatformFeePercent(g.platformFeePercent)
  const pot = round2(g.amount * Math.max(0, g.maxMembers - 1))
  const platformFeeExample = round2(pot * fee / 100)
  const chargeExample = chargeBreakdown(g.amount, 'contribution')
  const collateralFloor = round2(g.trustedCircle ? g.amount / 2 : g.amount)
  const payBeforeJoin = g.payBeforeJoin ?? GROUP_RULE_DEFAULTS.payBeforeJoin
  const guarantorRequired = g.guarantorRequired ?? GROUP_RULE_DEFAULTS.guarantorRequired
  const earlyWithdrawalAllowed = g.earlyWithdrawalAllowed ?? GROUP_RULE_DEFAULTS.earlyWithdrawalAllowed
  const earlyWithdrawalFeePercent = effectiveEarlyWithdrawalFeePercent(g.earlyWithdrawalFeePercent)
  const newMemberCollectLast = g.newMemberCollectLast ?? GROUP_RULE_DEFAULTS.newMemberCollectLast
  return {
    rulesVersion: Math.max(g.rulesVersion ?? CURRENT_RULES_VERSION, CURRENT_RULES_VERSION),
    platformRulesVersion: CURRENT_RULES_VERSION,
    payBeforeJoin, guarantorRequired, earlyWithdrawalAllowed,
    earlyWithdrawalFeePercent, newMemberCollectLast, trustedCircle: g.trustedCircle ?? false,
    groupName: g.name,
    contribution: round2(g.amount),
    frequency: g.frequency,
    maxMembers: g.maxMembers,
    potPerRound: round2(g.amount * Math.max(0, g.maxMembers - 1)),
    collateral: round2(g.collateral),
    lateFee: round2(g.lateFee),
    graceDays: g.graceDays,
    platformFeePercent: fee,
    orderRule: ROTATION_RULE_TEXT,
    summary: [
      `Pay ${ghs(g.amount)} every ${g.frequency} round. The collector that round does not pay; the pot is ${ghs(pot)}.`,
      `Net pot example: a full pot of ${ghs(pot)} minus the ${fee}% platform fee (${ghs(platformFeeExample)}) pays ${ghs(pot - platformFeeExample)} to a non-premium collector; a Premium collector receives the full ${ghs(pot)}. The ${ghs(TRANSFER_FEE_GHS)} Paystack transfer cost is paid by the platform out of its fees — it is never deducted from the member, who receives the stated net amount in full.`,
      g.collateral > 0
        ? `Pay ${ghs(g.collateral)} collateral (security money) before the cycle starts. It is returned when the cycle ends clean; if you collect and then stop paying, it is used to cover what you owe. New/unproven members post at least ${ghs(collateralFloor)} even if that is more than the admin amount. The Paystack payment fee you pay on top of collateral goes to Paystack and is not returned with the collateral.`
        : `The admin set collateral to ${ghs(0)}, but the platform floor still applies: new/unproven members still post ${ghs(collateralFloor)} collateral (security money${g.trustedCircle ? ', half a contribution in a trusted/family circle' : ', one contribution'}) before collecting. Proven members post ${ghs(0)} in this group. Collateral is returned when the cycle ends clean; the Paystack payment fee paid on top of it goes to Paystack and is not returned.`,
      newMemberCollectLast ? ROTATION_RULE_TEXT : 'Collection order in this group follows join order (the admin turned off new-member-collect-last). The order is still locked at cycle start and shown to everyone.',
      payBeforeJoin
        ? `Pay before you join: collateral plus your first ${ghs(g.amount)} contribution are paid upfront before your spot becomes active. The first contribution is held and applied to your first round.`
        : 'No upfront first contribution: you pay collateral (if any) before the cycle starts, then contribute each round.',
      guarantorRequired
        ? 'Collecting early with a new or low-trust record needs a guarantor (a person who backs you): another verified member who agrees in the app to cover you up to a stated amount if you default.'
        : 'This group admin turned off the guarantor requirement for early collectors. Collateral, default debt and platform fraud checks still apply.',
      'Platform minimums no admin can waive, in any group including family: one account per phone and verified ID, NO verified ID = NO payout, and payout only to a mobile money number matching your verified phone/name.',
      ...(g.trustedCircle ? [`This is a trusted/family circle: collateral default is lower and the guarantor is optional, but ID, phone and payout name-match stay mandatory, new/unproven members still post at least half a contribution as collateral, and the pot is capped at ${ghs(TRUSTED_POT_CAP)} until the collector is verified and proven.`] : []),
      `Late payment after ${g.graceDays} grace day(s) adds a ${ghs(g.lateFee)} late fee: half goes to the group pot, half is platform revenue. Paying the contribution afterwards does not waive the late fee — it stays payable until paid (partial payments reduce it).`,
      `Payments (contribution, collateral, upfront, late fee, debt repayment) add Paystack's ${PAYSTACK_FEE_PERCENT}% payment fee on top, grossed up so the full amount still counts after Paystack takes its cut of the total — example: a ${ghs(g.amount)} contribution costs ${ghs(chargeExample.total)} in total (${ghs(chargeExample.paymentFee)} fee), shown before you pay. The pot itself is contributions only. Premium price is all-in. Paying in instalments grosses up each instalment separately and rounds up to the pesewa each time, so splitting can cost a few pesewas more in fees.`,
      'If you collect and then miss a payment past the grace period, or leave owing money: your collateral is applied to the debt, your guarantor is charged up to their cap, the rest stays as a recorded debt, and you cannot join new groups until it is cleared.',
      `A ${fee}% platform fee is deducted from non-premium payouts (Premium pays 0%). If Premium lapses before your round completes, the platform fee applies only to cash still to be paid out at completion — money you already withdrew early while Premium is never charged the platform fee afterwards.`,
      ...(earlyWithdrawalAllowed
        ? [`Early withdrawal is Premium-only, only from verified money already paid in, and carries a ${earlyWithdrawalFeePercent}% fee (platform minimum ${EARLY_WITHDRAWAL_FEE_FLOOR_PERCENT}%; the admin may set it higher, never lower), shown before you confirm. You receive the amount minus that fee; the ${ghs(TRANSFER_FEE_GHS)} transfer cost is paid by the platform, not deducted from you.`]
        : []),
    ],
  }
}

export const RULES_SECTIONS: { title: string; body: string[] }[] = [
  {
    title: 'How susu works here',
    body: [
      'A susu group is a rotating savings circle. Every member pays the same contribution each round — daily, weekly, bi-weekly or monthly, as the group agreed.',
      'In each round one member is the collector and takes the pot. The collector does not contribute in their own round, so the pot is the contribution multiplied by the number of other members. Example: 6 members paying GH₵100 — the pot is GH₵500.',
      'Joining is a commitment for the whole cycle. You keep paying every round, including after you have collected your pot. That is the whole point of susu: the people who collected early carry the people who collect late.',
    ],
  },
  {
    title: 'Collection order (who collects first)',
    body: [
      ROTATION_RULE_TEXT,
      'The order is locked when the cycle starts and shown to every member. The group admin cannot quietly move themselves or a friend to the front; any change is written in the group activity log for everyone to see.',
    ],
  },
  {
    title: 'Collateral',
    body: [
      'Some groups ask for collateral before the cycle starts. It is your security money, held against the chance that you collect and then stop paying.',
      'Finish the cycle clean and your collateral is sent back to your mobile money. If you default, only the amount you owe is taken from it — any remainder is still yours and is refunded. The Paystack payment fee you paid on top when posting collateral goes to Paystack and is not returned with the collateral.',
      'Even if a group admin sets collateral to GH₵0, new/unproven members still post security money of at least one contribution (half a contribution in a trusted/family circle). That platform floor cannot be switched off, and it is shown before you join.',
    ],
  },
  {
    title: 'Guarantor for early collectors',
    body: [
      'Collecting in the first half of a cycle with a new or low-trust record requires a guarantor: another verified member of the group who accepts in the app, with the exact amount they are covering shown before they accept.',
      'No accepted guarantor, no early collection. If the collector defaults, the guarantor is notified and charged up to the amount they agreed — first from their own collateral, then as a recorded debt they must repay.',
    ],
  },
  {
    title: 'Late fees and grace period',
    body: [
      'Each group sets a grace period in days and a late fee. Pay within the grace period and nothing extra is charged. After it, the late fee is added once for that round. Half of every late fee goes to the group pot (the collector receives it), half is platform revenue.',
      'Paying the contribution late does not waive the late fee. The late fee stays outstanding until it is paid; partial payments reduce what is left, and the exact amount still payable is shown in the app.',
      'You can pay a contribution in instalments. Every payment is recorded; a round is only settled when the full amount is in. Each instalment carries its own grossed-up Paystack fee rounded up to the pesewa, so splitting a payment can cost a few pesewas more in fees than paying once.',
    ],
  },
  {
    title: 'Default: collect and stop paying',
    body: [
      'You are in default if you have collected your pot (or taken an early withdrawal) and then miss a contribution past the grace period, or if you leave the group owing money.',
      'When that happens, in order: (1) your collateral is applied to what you owe, (2) your guarantor is charged up to their agreed cap, (3) anything left becomes a recorded debt in your name.',
      'A default is flagged in the group for all members to see, it lowers your trust score, and you cannot join or create new groups until the debt is cleared. Repaying the debt in the app clears the flag and restores your standing.',
      'eSusu cannot force money out of your mobile money account — no app can. What it does is make running expensive and visible: collateral gone, guarantor charged, debt on record, and no new group until you settle.',
    ],
  },
  {
    title: 'Early withdrawal',
    body: [
      'Premium members who are collecting this round may withdraw early, but only from contributions already paid in by other members — never from money that has not arrived.',
      'Anything withdrawn early is deducted from the final pot for that round. Early withdrawal carries a fee of at least 1% (platform minimum — your group admin may set it higher, never lower). The exact fee and the amount you will receive are shown before you confirm. You receive that stated net amount in full — the GH₵1 Paystack transfer cost is paid by the platform out of its fees, never deducted from you.',
      'If your Premium lapses before the round completes, money you already withdrew early while Premium is never charged the platform payout fee afterwards. The platform fee at round completion applies only to cash still to be paid out then.',
    ],
  },
  {
    title: 'Leaving a group (exit) and debt',
    body: [
      'Leave before collecting: you exit, and any collateral remainder due to you is refunded to your mobile money. Refunds are not instant: the refund is recorded as pending, checked (identity, payout name-match, any debt it must first cover), then sent by transfer — the app shows it as pending until Paystack confirms, and tells you the reason if it is held (for example no saved payment method, a name mismatch, or the platform balance needing a top-up). Do not assume a pending refund has been paid.',
      'Leave after collecting: the contributions for the rounds still to come become a debt. Collateral and guarantor cover what they can; the rest stays recorded until repaid. Any collateral remainder after covering the debt follows the same pending-then-sent refund process above.',
    ],
  },
  {
    title: 'Fees',
    body: [
      'A 2% platform fee is deducted from non-premium payouts (the exact % for your group is shown before you join and is the % actually charged). Example: a GH₵500 pot minus 2% (GH₵10) pays GH₵490 to a non-premium collector. Premium (GH₵49/month or GH₵399/year) pays 0% payout fee and unlocks early withdrawal and the AI advisor. The Premium price is all-in.',
      'Premium does not auto-renew: you pay once for the month or year you choose, it ends when that period ends, and nothing is charged again unless you buy it again. Premium payments are not refundable once the period has started, except where the payment was taken in error or Premium was never activated — contact support with the payment reference in those cases.',
      'If Premium lapses mid-round after an early withdrawal, the platform fee at round completion applies only to cash still to be paid out — amounts already withdrawn while Premium are not charged again.',
      'When you pay a contribution, collateral, upfront amount, late fee or debt repayment, Paystack\'s 1.95% payment fee is added on top, grossed up because Paystack takes 1.95% of the total charged (example: a GH₵100 contribution costs GH₵101.99 in total — GH₵1.99 fee — so the full GH₵100 still counts). The exact total is shown before you pay. The fee goes to Paystack, not into the pot — the pot is contributions only, so collectors are never shorted by it. Paying in instalments grosses up and rounds up each instalment separately, so splitting can cost a few pesewas more.',
      'Every payout, early withdrawal and refund transfer also costs GH₵1 in Paystack transfer fees. The platform absorbs that GH₵1 from its platform fee and other fees: you receive the stated net amount in full and the GH₵1 is never deducted from you.',
      'Early withdrawal fee: at least 1%, shown before you confirm. Late fees split half to the group pot, half to the platform, and are not waived by paying the contribution afterwards. The payment fee paid on top of collateral is not returned when collateral is refunded.',
      'Payments and payouts run through Paystack in Ghana cedis. A payment counts only when Paystack confirms it — if money leaves your account without confirmation in the app, keep the reference and contact support instead of paying again.',
    ],
  },
  {
    title: 'Fraud prevention and holds',
    body: [
      'One account per phone number, and one verified ID per account. ID verification is a platform rule — no admin can switch it off, in any group including family: no verified ID, no payout. Payouts go only to a mobile money number that matches your verified phone and name; a mismatch puts the payout on hold for admin review, with the reason shown to you — never a silent block.',
      'Admins may mark a group a trusted/family circle to lower collateral defaults and make the guarantor optional, but ID, phone and payout name-match stay mandatory, unproven members still post collateral, and the pot stays capped until the collector is verified and proven.',
      'New accounts have a short cooling period before they can collect, and there are daily limits on joining groups, withdrawals and payout attempts. Admin actions are audit-logged; balances are never edited silently — corrections are ledger entries with a reason.',
    ],
  },
  {
    title: 'Disputes',
    body: [
      'First talk to your group admin — every payment, seizure, guarantor charge and payout is in the group activity log with amounts and references.',
      'If that fails, contact support from the Support page with your group name, your account phone number and the payment reference. Keep screenshots of any mobile money confirmation.',
      'eSusu is not a bank. Contributions and collateral are paid into eSusu\'s pooled Paystack balance and held there until payout or refund — that is custody, so only join groups and amounts you trust, and read the Terms for who operates eSusu and its current pilot limits. Members are responsible for who they admit to their group.',
    ],
  },
  {
    title: 'Rules changes',
    body: [
      `These rules are version ${CURRENT_RULES_VERSION}. If the rules change, you will be asked to read and accept the new version before you can collect again. Your acceptance (who, which group, which version, when) is recorded.`,
    ],
  },
]

// ── P0 money-leak pure rules (unit-tested) ─────────────────
/** Payout may only draw on verified cash, never manual marks. */
export function payoutFromCash(o: {
  cashCollected: number; alreadyWithdrawn: number; commission: number
}): number {
  return round2(o.cashCollected - o.alreadyWithdrawn - o.commission)
}
/** Commission is on cash actually collected, not the gross pot. */
export function commissionOnCash(cashCollected: number, feePercent: number, premium: boolean): number {
  if (premium) return 0
  const pct = Number.isFinite(feePercent) && feePercent >= 0 && feePercent <= 10 ? feePercent : 2
  return round2(Math.max(0, cashCollected) * pct / 100)
}
/**
 * Commission due at round completion. Amounts already withdrawn early
 * are EXCLUDED from the commission base: early withdrawal is
 * Premium-only, so charging commission on them later (e.g. Premium
 * lapsed before round end) would double-charge money taken fee-free.
 * Only the cash still to be paid out at completion bears commission,
 * and only if the collector is not Premium at completion.
 */
export function commissionOnRemainingCash(o: {
  cashCollected: number; alreadyWithdrawn: number; feePercent: number; premium: boolean
}): number {
  const remaining = Math.max(0, Number(o.cashCollected || 0) - Number(o.alreadyWithdrawn || 0))
  return commissionOnCash(remaining, o.feePercent, o.premium)
}
/** A new charge may not exceed what is still owed after counting
 *  live (unexpired) pending reservations for the same obligation. */
export function reservationFits(amount: number, remaining: number, livePendingTotal: number): boolean {
  return round2(amount + livePendingTotal) <= round2(remaining) + 0.001
}
/** Partial refund: reverse only the refunded slice, cumulatively. */
export function refundSlice(o: {
  txAmount: number; alreadyRefunded: number; refundAmount: number
}): { slice: number; cumulative: number; fullyRefunded: boolean } {
  const slice = round2(Math.max(0, Math.min(o.refundAmount, o.txAmount - o.alreadyRefunded)))
  const cumulative = round2(o.alreadyRefunded + slice)
  return { slice, cumulative, fullyRefunded: cumulative >= round2(o.txAmount) - 0.001 }
}
/** Exit debt: every round still owed after collecting (incl. an
 *  unpaid current round), not just rounds after the current one. */
export function exitDebt(o: {
  hasCollected: boolean; memberCount: number; currentRound: number
  amount: number; currentRoundUnpaid?: number; lateFee?: number
}): number {
  if (!o.hasCollected) return 0
  const future = Math.max(0, o.memberCount - o.currentRound) * o.amount
  return round2(future + Math.max(0, o.currentRoundUnpaid ?? 0) + Math.max(0, o.lateFee ?? 0))
}
export const GUARANTOR_MAX_LIVE = 2
export const GUARANTOR_AGGREGATE_CAP = 5000 // GH₵ across all groups
/** Guarantor must be proven (not merely trust-seeded), verified,
 *  debt-free, within live/aggregate caps, and not reciprocal. */
export function guarantorEligible(o: {
  profile: TrustProfile; defaultFlag?: boolean; openDebt: number
  liveGuarantees: number; aggregateExposure: number; newCap: number
  reciprocal: boolean
}): string | null {
  if (o.profile.verificationStatus !== 'verified') return 'Guarantor must have a verified ID'
  if (!isProven(o.profile)) return 'Guarantor needs a proven record (a finished cycle or 6+ payments). A new account cannot guarantee, however high its starting trust score.'
  if (o.defaultFlag || o.openDebt > 0) return 'Guarantor has an open debt/default and cannot guarantee'
  if (o.reciprocal) return 'Reciprocal guarantees are not allowed: this member is already guaranteed by the collector'
  if (o.liveGuarantees >= GUARANTOR_MAX_LIVE) return `Guarantor already covers ${GUARANTOR_MAX_LIVE} live guarantees`
  if (round2(o.aggregateExposure + o.newCap) > GUARANTOR_AGGREGATE_CAP)
    return `Guarantor aggregate exposure would exceed the GH₵${GUARANTOR_AGGREGATE_CAP} platform cap`
  return null
}
export function validSupportEmail(v: string | null | undefined): string | null {
  if (!v) return null
  const e = v.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return null
  if (e.endsWith('@example.com') || e.includes('example.')) return null
  return e
}
