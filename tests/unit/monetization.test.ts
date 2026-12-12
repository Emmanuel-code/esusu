import {
  chargeBreakdown, effectiveEarlyWithdrawalFeePercent, lateFeeSplit,
  groupRulesSnapshot, CURRENT_RULES_VERSION, PAYSTACK_FEE_PERCENT,
  TRANSFER_FEE_GHS, effectivePlatformFeePercent, lateFeeOutstanding,
  withdrawAvailable, commissionOnRemainingCash,
} from '@/lib/failsafe'

describe('Paystack fee pass-through (grossed up)', () => {
  it('charges ceil(base/0.9805) so net after 1.95%-of-total >= base', () => {
    expect(chargeBreakdown(100, 'contribution')).toEqual({ base: 100, paymentFee: 1.99, total: 101.99 })
    expect(chargeBreakdown(1000, 'collateral')).toEqual({ base: 1000, paymentFee: 19.89, total: 1019.89 })
    for (const base of [0.01, 1, 10, 33.33, 49, 100, 500, 1234.56, 10000]) {
      const { paymentFee, total } = chargeBreakdown(base, 'contribution')
      expect(Math.round((base + paymentFee) * 100)).toBe(Math.round(total * 100))
      // Paystack keeps 1.95% of the total; what remains covers the base.
      expect(total * (1 - PAYSTACK_FEE_PERCENT / 100)).toBeGreaterThanOrEqual(base - 1e-9)
      // And it is the smallest such pesewa total (one pesewa less fails,
      // unless the base is tiny enough that the fee rounds to 0).
      if (paymentFee > 0)
        expect((total - 0.01) * (1 - PAYSTACK_FEE_PERCENT / 100)).toBeLessThan(base)
    }
  })
  it('applies to upfront, late fee and debt repayment', () => {
    for (const type of ['upfront', 'late_fee', 'debt_repayment'])
      expect(chargeBreakdown(200, type)).toEqual({ base: 200, paymentFee: 3.98, total: 203.98 })
  })
  it('premium is all-in: platform absorbs the fee', () => {
    expect(chargeBreakdown(49, 'premium')).toEqual({ base: 49, paymentFee: 0, total: 49 })
    expect(chargeBreakdown(399, 'premium').total).toBe(399)
  })
  it('rounds total up to pesewas', () => {
    expect(chargeBreakdown(33.33, 'contribution')).toEqual({ base: 33.33, paymentFee: 0.67, total: 34 })
    expect(PAYSTACK_FEE_PERCENT).toBe(1.95)
  })
})

describe('transfer fee', () => {
  it('is GH₵1, absorbed by the platform', () => {
    expect(TRANSFER_FEE_GHS).toBe(1)
  })
})

describe('platform fee clamp (display = charged)', () => {
  it('clamps to 0–10 with default 2', () => {
    expect(effectivePlatformFeePercent(undefined)).toBe(2)
    expect(effectivePlatformFeePercent(null)).toBe(2)
    expect(effectivePlatformFeePercent(0)).toBe(0)
    expect(effectivePlatformFeePercent(2.5)).toBe(2.5)
    expect(effectivePlatformFeePercent(99)).toBe(2)
    expect(effectivePlatformFeePercent(-1)).toBe(2)
    expect(effectivePlatformFeePercent(NaN)).toBe(2)
  })
})

describe('premium lapse: no double charge on early withdrawals', () => {
  it('commission base excludes already-withdrawn amounts', () => {
    // Withdrew 300 while Premium, lapsed, 200 cash remains: 2% of 200.
    expect(commissionOnRemainingCash({ cashCollected: 500, alreadyWithdrawn: 300, feePercent: 2, premium: false })).toBe(4)
    expect(commissionOnRemainingCash({ cashCollected: 500, alreadyWithdrawn: 500, feePercent: 2, premium: false })).toBe(0)
    expect(commissionOnRemainingCash({ cashCollected: 500, alreadyWithdrawn: 0, feePercent: 2, premium: false })).toBe(10)
    expect(commissionOnRemainingCash({ cashCollected: 500, alreadyWithdrawn: 300, feePercent: 2, premium: true })).toBe(0)
  })
})

describe('withdraw available / late fee outstanding', () => {
  it('available = verified cash + late credit − drawn, floored at 0', () => {
    expect(withdrawAvailable({ cashCollected: 300, lateFeeCredit: 5, alreadyDrawn: 100 })).toBe(205)
    expect(withdrawAvailable({ cashCollected: 300, alreadyDrawn: 300 })).toBe(0)
    expect(withdrawAvailable({ cashCollected: 0, lateFeeCredit: 0, alreadyDrawn: 50 })).toBe(0)
  })
  it('partial late-fee payments reduce the payable amount', () => {
    expect(lateFeeOutstanding(10, 0)).toBe(10)
    expect(lateFeeOutstanding(10, 4)).toBe(6)
    expect(lateFeeOutstanding(10, 12)).toBe(0)
  })
})

describe('early-withdrawal fee floor', () => {
  it('never below 1%, admin may set higher', () => {
    expect(effectiveEarlyWithdrawalFeePercent(0)).toBe(1)
    expect(effectiveEarlyWithdrawalFeePercent(0.5)).toBe(1)
    expect(effectiveEarlyWithdrawalFeePercent(null)).toBe(1)
    expect(effectiveEarlyWithdrawalFeePercent(undefined)).toBe(1)
    expect(effectiveEarlyWithdrawalFeePercent(2.5)).toBe(2.5)
    expect(effectiveEarlyWithdrawalFeePercent(99)).toBe(10)
  })
})

describe('late fee split', () => {
  it('half pot, half platform, sums to the fee', () => {
    expect(lateFeeSplit(10)).toEqual({ potShare: 5, platformShare: 5 })
    const s = lateFeeSplit(7.77)
    expect(s.potShare + s.platformShare).toBeCloseTo(7.77)
    expect(lateFeeSplit(0)).toEqual({ potShare: 0, platformShare: 0 })
  })
})

describe('rules snapshot v4 discloses fees pre-join', () => {
  const base = {
    name: 'Test', amount: 100, frequency: 'weekly', maxMembers: 6,
    collateral: 100, lateFee: 10, graceDays: 5, earlyWithdrawalFeePercent: 0,
  }
  it('shows floor, grossed-up pass-through, transfer fee and split plainly', () => {
    expect(CURRENT_RULES_VERSION).toBe(4)
    const snap = groupRulesSnapshot(base)
    expect(snap.earlyWithdrawalFeePercent).toBe(1)
    expect(snap.platformFeePercent).toBe(2)
    const text = snap.summary.join(' ')
    expect(text).toContain('1.95%')
    expect(text).toContain('GH₵101.99') // grossed-up example for GH₵100
    expect(text).toContain('half goes to the group pot')
    expect(text).toContain('platform minimum 1%')
    expect(text).toContain('GH₵1.00 Paystack transfer cost is paid by the platform')
    expect(text).toContain('never deducted from the member')
    // Net-pot example: pot 500, fee 10, net 490.
    expect(text).toContain('GH₵500.00')
    expect(text).toContain('GH₵490.00')
    expect(text).toContain('does not waive the late fee')
    expect(text).toContain('not returned with the collateral')
    expect(text).toContain('already withdrew early while Premium is never charged')
  })
  it('discloses the collateral floor when admin set 0', () => {
    const snap = groupRulesSnapshot({ ...base, collateral: 0 })
    const text = snap.summary.join(' ')
    expect(text).toContain('admin set collateral to GH₵0.00')
    expect(text).toContain('new/unproven members still post GH₵100.00')
    const trusted = groupRulesSnapshot({ ...base, collateral: 0, trustedCircle: true })
    expect(trusted.summary.join(' ')).toContain('still post GH₵50.00')
  })
  it('omits the early-withdrawal line when the admin disabled it', () => {
    const snap = groupRulesSnapshot({ ...base, earlyWithdrawalAllowed: false })
    expect(snap.summary.join(' ')).not.toContain('Early withdrawal is Premium-only')
    const allowed = groupRulesSnapshot({ ...base, earlyWithdrawalAllowed: true })
    expect(allowed.summary.join(' ')).toContain('Early withdrawal is Premium-only')
  })
  it('clamps the displayed platform fee to the charged fee', () => {
    expect(groupRulesSnapshot({ ...base, platformFeePercent: 99 }).platformFeePercent).toBe(2)
    expect(groupRulesSnapshot({ ...base, platformFeePercent: 99 }).summary.join(' ')).toContain('2% platform fee')
    expect(groupRulesSnapshot({ ...base, platformFeePercent: 3 }).summary.join(' ')).toContain('3% platform fee')
  })
})
