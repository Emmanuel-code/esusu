import {
  chargeBreakdown, effectiveEarlyWithdrawalFeePercent, lateFeeSplit,
  groupRulesSnapshot, CURRENT_RULES_VERSION, PAYSTACK_FEE_PERCENT,
} from '@/lib/failsafe'

describe('Paystack fee pass-through', () => {
  it('adds 1.95% on top, pot base unchanged', () => {
    expect(chargeBreakdown(100, 'contribution')).toEqual({ base: 100, paymentFee: 1.95, total: 101.95 })
    expect(chargeBreakdown(1000, 'collateral')).toEqual({ base: 1000, paymentFee: 19.5, total: 1019.5 })
  })
  it('applies to upfront, late fee and debt repayment', () => {
    for (const type of ['upfront', 'late_fee', 'debt_repayment'])
      expect(chargeBreakdown(200, type).paymentFee).toBe(3.9)
  })
  it('premium is all-in: platform absorbs the fee', () => {
    expect(chargeBreakdown(49, 'premium')).toEqual({ base: 49, paymentFee: 0, total: 49 })
    expect(chargeBreakdown(399, 'premium').total).toBe(399)
  })
  it('rounds fee to pesewas', () => {
    expect(chargeBreakdown(33.33, 'contribution')).toEqual({ base: 33.33, paymentFee: 0.65, total: 33.98 })
    expect(PAYSTACK_FEE_PERCENT).toBe(1.95)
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

describe('rules snapshot v3 discloses fees pre-join', () => {
  it('shows floor, pass-through and split plainly', () => {
    expect(CURRENT_RULES_VERSION).toBe(3)
    const snap = groupRulesSnapshot({
      name: 'Test', amount: 100, frequency: 'weekly', maxMembers: 6,
      collateral: 100, lateFee: 10, graceDays: 5, earlyWithdrawalFeePercent: 0,
    })
    expect(snap.earlyWithdrawalFeePercent).toBe(1)
    const text = snap.summary.join(' ')
    expect(text).toContain('1.95%')
    expect(text).toContain('half goes to the group pot')
    expect(text).toContain('platform minimum 1%')
  })
})
