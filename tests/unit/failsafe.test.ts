import {
  seizeMath, guarantorCap, guarantorCharge, rotationOrder, needsGuarantor,
  effectiveCollateralDue, isProven, isNewOrLowTrust, isContributionDefault,
  coolingHold, namesMatch, groupRulesSnapshot, CURRENT_RULES_VERSION,
  GROUP_RULE_DEFAULTS, TRUSTED_POT_CAP,
} from '@/lib/failsafe'

const proven = { trustScore: 90, totalPayments: 12, roundsCompleted: 1 }
const newUser = { trustScore: 50, totalPayments: 0, roundsCompleted: 0 }

describe('collateral seize math', () => {
  test('partial seize takes only what is owed', () => {
    expect(seizeMath(60, 100)).toEqual({ seized: 60, remainderCollateral: 40, debtAfterSeize: 0 })
  })
  test('full seize leaves shortfall as debt', () => {
    expect(seizeMath(250, 100)).toEqual({ seized: 100, remainderCollateral: 0, debtAfterSeize: 150 })
  })
  test('nothing owed seizes nothing', () => {
    expect(seizeMath(0, 100)).toEqual({ seized: 0, remainderCollateral: 100, debtAfterSeize: 0 })
  })
  test('double-seize safe: zero balance takes nothing', () => {
    const first = seizeMath(80, 100)
    expect(seizeMath(80, 100 - first.seized).seized).toBeLessThanOrEqual(20)
    expect(seizeMath(80, 0)).toEqual({ seized: 0, remainderCollateral: 0, debtAfterSeize: 80 })
  })
})

describe('guarantor liability', () => {
  test('cap is amount x rounds still owed after collecting', () => {
    expect(guarantorCap(100, 1, 6)).toBe(500)
    expect(guarantorCap(100, 3, 6)).toBe(300)
    expect(guarantorCap(100, 6, 6)).toBe(0)
  })
  test('charge never exceeds cap', () => {
    expect(guarantorCharge(200, 500, 0)).toBe(200)
    expect(guarantorCharge(900, 500, 0)).toBe(500)
    expect(guarantorCharge(900, 500, 450)).toBe(50) // already charged counts
    expect(guarantorCharge(100, 500, 500)).toBe(0)
  })
})

describe('rotation ordering', () => {
  const m = (id: string, p: object, extra: object = {}) =>
    ({ memberId: id, ...newUser, ...p, ...extra })
  test('proven collect before new; creator gets no favour', () => {
    const order = rotationOrder([
      m('creator-new', {}),
      m('proven1', proven),
      m('new1', {}),
      m('proven2', { trustScore: 80, totalPayments: 8, roundsCompleted: 0 }),
    ]).map(x => x.memberId)
    expect(order.indexOf('proven1')).toBeLessThan(order.indexOf('creator-new'))
    expect(order.indexOf('proven2')).toBeLessThan(order.indexOf('new1'))
  })
  test('members with debt/default go last', () => {
    const order = rotationOrder([
      m('debtor', proven, { hasOpenDebt: true }),
      m('clean-new', {}),
    ])
    expect(order.map(x => x.memberId)).toEqual(['clean-new', 'debtor'])
  })
  test('default flag alone sends member last', () => {
    const order = rotationOrder([
      m('new1', {}), m('debtor', proven, { defaultFlag: true }),
    ])
    expect(order.map(x => x.memberId)).toEqual(['new1', 'debtor'])
  })
})

describe('guarantor requirement + trust tiers', () => {
  test('new user in first half needs guarantor', () => {
    expect(needsGuarantor(1, 6, newUser)).toBe(true)
    expect(needsGuarantor(3, 6, newUser)).toBe(true)
  })
  test('new user in second half does not', () => {
    expect(needsGuarantor(5, 6, newUser)).toBe(false)
  })
  test('proven early collector does not', () => {
    expect(needsGuarantor(1, 6, proven)).toBe(false)
  })
  test('proven definition', () => {
    expect(isProven(proven)).toBe(true)
    expect(isProven({ trustScore: 70, totalPayments: 6, roundsCompleted: 0 })).toBe(true)
    // Finished a cycle but trust crashed: proven history, still low-trust
    // for guarantor/collateral purposes.
    expect(isProven({ trustScore: 60, totalPayments: 9, roundsCompleted: 1 })).toBe(true)
    expect(isNewOrLowTrust({ trustScore: 60, totalPayments: 9, roundsCompleted: 1 })).toBe(true)
    expect(isNewOrLowTrust(newUser)).toBe(true)
  })
})

describe('admin rules + platform floors', () => {
  test('defaults: collateral 1x, pay-before-join on, guarantor on', () => {
    expect(GROUP_RULE_DEFAULTS.collateralMultiplier).toBe(1)
    expect(GROUP_RULE_DEFAULTS.payBeforeJoin).toBe(true)
    expect(GROUP_RULE_DEFAULTS.guarantorRequired).toBe(true)
    expect(GROUP_RULE_DEFAULTS.newMemberCollectLast).toBe(true)
  })
  test('admin cannot set collateral below floor for new members', () => {
    expect(effectiveCollateralDue(0, 100, newUser)).toBe(100)
    expect(effectiveCollateralDue(30, 100, newUser)).toBe(100)
    expect(effectiveCollateralDue(150, 100, newUser)).toBe(150)
  })
  test('trusted circle halves the floor, never removes it', () => {
    expect(effectiveCollateralDue(0, 100, newUser, true)).toBe(50)
    expect(effectiveCollateralDue(80, 100, newUser, true)).toBe(80)
  })
  test('proven members may have zero collateral if admin set it', () => {
    expect(effectiveCollateralDue(0, 100, proven)).toBe(0)
  })
  test('rules snapshot states ID rule and trusted cap plainly', () => {
    const s = groupRulesSnapshot({
      name: 'Fam', amount: 100, frequency: 'monthly', maxMembers: 6,
      collateral: 0, lateFee: 10, graceDays: 5, trustedCircle: true,
    })
    expect(s.rulesVersion).toBe(CURRENT_RULES_VERSION)
    expect(s.summary.join(' ')).toMatch(/NO verified ID = NO payout/)
    expect(s.summary.join(' ')).toContain('GH₵2000.00')
  })
})

describe('default definition + cooling + name match', () => {
  test('default only after collecting and past grace', () => {
    const base = { hasCollected: true, amountDue: 100, amountPaid: 0, dueDate: '2026-12-01', graceDays: 5 }
    expect(isContributionDefault({ ...base, today: '2026-12-07' })).toBe(true)
    expect(isContributionDefault({ ...base, today: '2026-12-05' })).toBe(false)
    expect(isContributionDefault({ ...base, hasCollected: false, today: '2026-12-20' })).toBe(false)
    expect(isContributionDefault({ ...base, amountPaid: 100, today: '2026-12-20' })).toBe(false)
  })
  test('cooling period for new accounts', () => {
    const now = new Date('2026-12-12T00:00:00Z').getTime()
    const young = { ...newUser, createdAt: '2026-12-10T00:00:00Z', verificationStatus: 'pending' }
    expect(coolingHold(young, false, now)).toMatch(/cooling/)
    expect(coolingHold({ ...young, verificationStatus: 'verified' }, true, now)).toBeNull()
    expect(coolingHold({ ...young, createdAt: '2026-11-01T00:00:00Z' }, false, now)).toBeNull()
  })
  test('name matching is forgiving but real', () => {
    expect(namesMatch('Emmanuel Jimah Bakeri', 'EMMANUEL BAKERI')).toBe(true)
    expect(namesMatch('Ama Serwaa', 'Kwame Mensah')).toBe(false)
    expect(namesMatch('', 'Ama')).toBe(false)
  })
})
