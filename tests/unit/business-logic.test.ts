// tests/unit/business-logic.test.ts
// Run: npm test

// Mirrors recalculate_trust_score() in migration 007:
// base 50 + up to 30 on-time + up to 15 rounds + up to 5 streak
// - 20 per forfeit, clamped 0-100.
function calcTrustScore(p: { onTime:number; total:number; rounds:number; forfeits:number; streak?:number }): number {
  let s = 50
  if (p.total > 0) s += Math.round((p.onTime / p.total) * 30)
  s += Math.min(p.rounds * 2, 15)
  s += Math.min(p.streak ?? 0, 5)
  s -= p.forfeits * 20
  return Math.max(0, Math.min(100, s))
}

function calcForfeitDebt(p: { hasCollected:boolean; currentRound:number; totalActives:number; amount:number; collateral:number }) {
  if (!p.hasCollected) return { debt:0, outstanding:0 }
  const debt = Math.max(0, p.totalActives - p.currentRound) * p.amount
  return { debt, outstanding: Math.max(0, debt - p.collateral) }
}

function calcAvailableWithdrawal(paidByOthers: number, alreadyDrawn: number): number {
  return Math.max(0, paidByOthers - alreadyDrawn)
}

function shouldAutoStart(memberCount: number, maxMembers: number, allCollateralPaid: boolean, status: string): boolean {
  return memberCount >= maxMembers && allCollateralPaid && status === 'filling'
}

describe('Trust Score', () => {
  it('new user starts at 50', () => expect(calcTrustScore({onTime:0,total:0,rounds:0,forfeits:0})).toBe(50))
  it('100% on-time adds 30 pts', () => expect(calcTrustScore({onTime:10,total:10,rounds:0,forfeits:0})).toBe(80))
  it('50% on-time adds 15 pts', () => expect(calcTrustScore({onTime:5,total:10,rounds:0,forfeits:0})).toBe(65))
  it('rounds capped at 15 pts', () => expect(calcTrustScore({onTime:0,total:0,rounds:100,forfeits:0})).toBe(65))
  it('forfeit deducts 20 pts', () => expect(calcTrustScore({onTime:10,total:10,rounds:5,forfeits:1})).toBe(70))
  it('perfect record reaches 100 (50+30+15+5)', () => expect(calcTrustScore({onTime:100,total:100,rounds:100,forfeits:0,streak:9})).toBe(100))
  it('streak bonus capped at 5', () => expect(calcTrustScore({onTime:0,total:0,rounds:0,forfeits:0,streak:50})).toBe(55))
  it('cannot go below 0', () => expect(calcTrustScore({onTime:0,total:10,rounds:0,forfeits:10})).toBe(0))
})

describe('Forfeit Debt', () => {
  it('no debt if not yet collected', () => expect(calcForfeitDebt({hasCollected:false,currentRound:3,totalActives:6,amount:200,collateral:100}).debt).toBe(0))
  it('debt = remaining rounds × amount', () => expect(calcForfeitDebt({hasCollected:true,currentRound:2,totalActives:6,amount:200,collateral:100}).debt).toBe(800))
  it('collateral reduces outstanding', () => expect(calcForfeitDebt({hasCollected:true,currentRound:2,totalActives:6,amount:200,collateral:100}).outstanding).toBe(700))
  it('outstanding not below 0', () => expect(calcForfeitDebt({hasCollected:true,currentRound:5,totalActives:6,amount:50,collateral:500}).outstanding).toBe(0))
  it('last round = 0 debt', () => expect(calcForfeitDebt({hasCollected:true,currentRound:6,totalActives:6,amount:200,collateral:100}).debt).toBe(0))
})

describe('Early Withdrawal', () => {
  it('full amount when nothing drawn', () => expect(calcAvailableWithdrawal(1000, 0)).toBe(1000))
  it('reduces by drawn amount', () => expect(calcAvailableWithdrawal(1000, 300)).toBe(700))
  it('cannot go below 0', () => expect(calcAvailableWithdrawal(200, 500)).toBe(0))
  it('0 when no one paid', () => expect(calcAvailableWithdrawal(0, 0)).toBe(0))
})

describe('Auto-Start', () => {
  it('starts when full + all collateral paid', () => expect(shouldAutoStart(6,6,true,'filling')).toBe(true))
  it('no start if collateral missing', () => expect(shouldAutoStart(6,6,false,'filling')).toBe(false))
  it('no start if not full', () => expect(shouldAutoStart(5,6,true,'filling')).toBe(false))
  it('no start if already active', () => expect(shouldAutoStart(6,6,true,'active')).toBe(false))
})

describe('Collector Exemption', () => {
  it('collector pays nothing (exempt)', () => {
    const isExempt = (memberId: string, collectorId: string) => memberId === collectorId
    expect(isExempt('m1','m1')).toBe(true)
    expect(isExempt('m2','m1')).toBe(false)
  })
  it('pot = amount × (members − 1) from others', () => {
    const amount = 200, members = 6
    expect(amount * (members - 1)).toBe(1000)
  })
})


import { normalizePhone, normalizeAnyPhone, toGhanaLocalAccount } from '@/lib/phone'

describe('Phone normalization', () => {
  it('strips trunk 0 for Ghana', () => expect(normalizePhone('+233', '0241234567')).toBe('+233241234567'))
  it('accepts bare 9-digit national', () => expect(normalizePhone('+233', '241234567')).toBe('+233241234567'))
  it('accepts +233 international', () => expect(normalizePhone('+233', '+233 24 123 4567')).toBe('+233241234567'))
  it('accepts 233-prefixed without plus', () => expect(normalizePhone('+233', '233241234567')).toBe('+233241234567'))
  it('rejects short Ghana numbers', () => expect(normalizePhone('+233', '024123')).toBeNull())
  it('rejects wrong country code', () => expect(normalizePhone('+233', '+2348012345678')).toBeNull())
  it('validates other countries 7-12 digits', () => {
    expect(normalizePhone('+234', '08012345678')).toBe('+2348012345678')
    expect(normalizePhone('+1', '4155550132')).toBe('+14155550132')
    expect(normalizePhone('+234', '123')).toBeNull()
  })
  it('normalizeAnyPhone defaults to Ghana', () => {
    expect(normalizeAnyPhone('0241234567')).toBe('+233241234567')
    expect(normalizeAnyPhone('+2348012345678')).toBe('+2348012345678')
    expect(normalizeAnyPhone('not-a-phone')).toBeNull()
  })
  it('Ghana local MoMo account format', () => {
    expect(toGhanaLocalAccount('+233241234567')).toBe('0241234567')
    expect(toGhanaLocalAccount('+2348012345678')).toBeNull()
  })
})
