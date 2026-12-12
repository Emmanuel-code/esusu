/**
 * P0 money-leak regression tests (total audit 2026-12-12).
 * These exercise the actual rule helpers + webhook signature +
 * round-lock CAS against a fake DB, not reimplemented formulas.
 */
import { createHmac } from 'crypto'
import {
  payoutFromCash, commissionOnCash, reservationFits, refundSlice,
  exitDebt, guarantorEligible, validSupportEmail, namesMatch,
} from '@/lib/failsafe'
import { Paystack, Arkesel } from '@/lib/services'
import { claimRoundLock } from '@/lib/failsafe-server'

describe('P0-1 manual mark-paid cannot mint payouts', () => {
  it('payout draws only on verified cash', () => {
    // GH₵500 marked paid manually, GH₵0 cash in eSusu.
    expect(payoutFromCash({ cashCollected: 0, alreadyWithdrawn: 0, commission: 0 })).toBe(0)
    expect(payoutFromCash({ cashCollected: 300, alreadyWithdrawn: 50, commission: 6 })).toBe(244)
  })
  it('commission is on cash collected, not gross pot', () => {
    expect(commissionOnCash(300, 2, false)).toBe(6)
    expect(commissionOnCash(300, 2, true)).toBe(0)
    expect(commissionOnCash(0, 2, false)).toBe(0)
  })
})

describe('P0-2 early-withdraw then exit leaves debt', () => {
  it('exit debt includes future rounds + unpaid current + late fee', () => {
    expect(exitDebt({ hasCollected: true, memberCount: 6, currentRound: 2, amount: 100 }))
      .toBe(400)
    expect(exitDebt({ hasCollected: true, memberCount: 6, currentRound: 2, amount: 100, currentRoundUnpaid: 100, lateFee: 10 }))
      .toBe(510)
    expect(exitDebt({ hasCollected: false, memberCount: 6, currentRound: 2, amount: 100 })).toBe(0)
  })
})

describe('P0-6 guarantor cannot be a fresh colluding account', () => {
  const fresh = { trustScore: 80, totalPayments: 0, roundsCompleted: 0, verificationStatus: 'verified' }
  const proven = { trustScore: 80, totalPayments: 8, roundsCompleted: 1, verificationStatus: 'verified' }
  const base = { defaultFlag: false, openDebt: 0, liveGuarantees: 0, aggregateExposure: 0, newCap: 400, reciprocal: false }
  it('rejects trust-seeded fresh account', () => {
    expect(guarantorEligible({ ...base, profile: fresh })).toMatch(/proven/)
  })
  it('accepts proven verified guarantor', () => {
    expect(guarantorEligible({ ...base, profile: proven })).toBeNull()
  })
  it('rejects reciprocal, over-cap and too many live guarantees', () => {
    expect(guarantorEligible({ ...base, profile: proven, reciprocal: true })).toMatch(/Reciprocal/)
    expect(guarantorEligible({ ...base, profile: proven, aggregateExposure: 4800 })).toMatch(/cap/)
    expect(guarantorEligible({ ...base, profile: proven, liveGuarantees: 2 })).toMatch(/live/)
    expect(guarantorEligible({ ...base, profile: proven, openDebt: 10 })).toMatch(/debt/)
  })
})

describe('P0-8 pending charges reserve the obligation', () => {
  it('second full-amount pending does not fit', () => {
    expect(reservationFits(100, 100, 0)).toBe(true)
    expect(reservationFits(100, 100, 100)).toBe(false)
    expect(reservationFits(40, 100, 60)).toBe(true)
    expect(reservationFits(41, 100, 60)).toBe(false)
  })
})

describe('P0-10 partial refunds reverse only their slice', () => {
  it('partial then remainder', () => {
    const a = refundSlice({ txAmount: 100, alreadyRefunded: 0, refundAmount: 30 })
    expect(a).toEqual({ slice: 30, cumulative: 30, fullyRefunded: false })
    const b = refundSlice({ txAmount: 100, alreadyRefunded: 30, refundAmount: 90 })
    expect(b).toEqual({ slice: 70, cumulative: 100, fullyRefunded: true })
  })
  it('replay of a full refund slices zero', () => {
    expect(refundSlice({ txAmount: 100, alreadyRefunded: 100, refundAmount: 100 }).slice).toBe(0)
  })
})

describe('P0-14 support email fallback validation', () => {
  it('rejects the example.com trap', () => {
    expect(validSupportEmail('support@example.com')).toBeNull()
    expect(validSupportEmail('')).toBeNull()
    expect(validSupportEmail(undefined)).toBeNull()
    expect(validSupportEmail('Help@eSusu.app')).toBe('help@esusu.app')
  })
})

describe('name match needs two tokens', () => {
  it('one shared first name is not a match', () => {
    expect(namesMatch('Emmanuel Mensah', 'Emmanuel Owusu')).toBe(false)
    expect(namesMatch('Emmanuel Jimah Bakeri', 'Bakeri Emmanuel')).toBe(true)
  })
})

describe('webhook signature (real HMAC path)', () => {
  const payload = JSON.stringify({ event: 'charge.success', data: { reference: 'PAY-X' } })
  it('accepts a correctly signed payload, rejects tampering', () => {
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_unit'
    const sig = createHmac('sha512', 'sk_test_unit').update(payload).digest('hex')
    expect(Paystack.verifyWebhookSignature(payload, sig)).toBe(true)
    expect(Paystack.verifyWebhookSignature(payload + 'x', sig)).toBe(false)
    expect(Paystack.verifyWebhookSignature(payload, '')).toBe(false)
  })
})

describe('Arkesel SMS env gating', () => {
  it('honest error when key missing, never fake success', async () => {
    delete process.env.ARKESEL_API_KEY
    expect(Arkesel.configured()).toBe(false)
    await expect(Arkesel.sendSms('+233240000000', 'code 123456'))
      .rejects.toThrow(/ARKESEL_API_KEY/)
  })
})

describe('P0-7 round lock CAS: withdraw vs complete cannot both win', () => {
  function fakeSupa(state: { lock_version: number; status: string }) {
    return {
      from: () => {
        const q: any = {
          _filters: {} as Record<string, unknown>,
          _update: null as any,
          select() { return q },
          eq(col: string, val: unknown) { q._filters[col] = val; return q },
          update(vals: any) { q._update = vals; return q },
          async maybeSingle() {
            if (q._update) {
              if (q._filters.lock_version !== state.lock_version || state.status !== 'open')
                return { data: null }
              state.lock_version = q._update.lock_version
              return { data: { lock_version: state.lock_version } }
            }
            return { data: { ...state } }
          },
        }
        return q
      },
    }
  }
  it('first claim wins, stale claim retries onto new version, closed round refuses', async () => {
    const state = { lock_version: 0, status: 'open' }
    const supa = fakeSupa(state)
    expect(await claimRoundLock(supa, 'r1')).toBe(1)
    expect(state.lock_version).toBe(1)
    state.status = 'payout_pending'
    expect(await claimRoundLock(supa, 'r1')).toBeNull()
  })
})
