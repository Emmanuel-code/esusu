// Double-entry ledger writes. Balanced debit/credit pairs under a
// unique source_key; replays insert nothing (unique index).
import { round2 } from '@/lib/api-helpers'
import { TRANSFER_FEE_GHS } from '@/lib/failsafe'

type Supa = any
export interface LedgerEntry { account: string; debit?: number; credit?: number }

export async function recordLedger(supa: Supa, o: {
  sourceKey: string
  transactionId?: string | null
  groupId?: string | null
  userId?: string | null
  memo?: string
  entries: LedgerEntry[]
}): Promise<void> {
  const rows = o.entries
    .map(e => ({
      transaction_id: o.transactionId ?? null,
      group_id: o.groupId ?? null,
      user_id: o.userId ?? null,
      account: e.account,
      debit: round2(e.debit ?? 0),
      credit: round2(e.credit ?? 0),
      currency: 'GHS',
      source_key: o.sourceKey,
      memo: o.memo ?? null,
    }))
    .filter(r => r.debit > 0 || r.credit > 0)
  if (!rows.length) return
  const debits = round2(rows.reduce((s, r) => s + r.debit, 0))
  const credits = round2(rows.reduce((s, r) => s + r.credit, 0))
  if (Math.abs(debits - credits) > 0.001)
    throw new Error(`Unbalanced ledger ${o.sourceKey}: Dr ${debits} Cr ${credits}`)
  const { error } = await supa.from('ledger_entries')
    .upsert(rows, { onConflict: 'source_key,account', ignoreDuplicates: true })
  if (error) throw error
}

/** Cash in from a member: Dr paystack_cash, Cr member liability. */
export const cashInEntries = (amount: number, liability: string): LedgerEntry[] => [
  { account: 'paystack_cash', debit: amount },
  { account: liability, credit: amount },
]
/** Cash out to a member: Dr liability, Cr paystack_cash. */
/** Charge in with pass-through payment fee: Dr cash (total),
 *  Cr liability (base), Cr payment_fee_passthrough (Paystack's cut). */
export const chargeInEntries = (base: number, paymentFee: number, liability: string): LedgerEntry[] => [
  { account: 'paystack_cash', debit: round2(base + paymentFee) },
  { account: liability, credit: base },
  { account: 'payment_fee_passthrough', credit: paymentFee },
]
/**
 * Cash out to a member by Paystack transfer: the member receives
 * `amount` in full; Paystack additionally debits the GH₵1 transfer
 * fee from the platform balance. The platform absorbs that fee from
 * its platform fee / other fees, so it is booked as a platform
 * expense — never deducted from the member:
 *   Dr liability (amount), Dr transfer_fee_expense (GH₵1),
 *   Cr paystack_cash (amount + GH₵1).
 * Pass transferFee=0 only for a cash-out that is not a Paystack
 * transfer. Callers' balance checks must cover amount + fee.
 */
export const cashOutEntries = (
  amount: number, liability: string, transferFee: number = TRANSFER_FEE_GHS,
): LedgerEntry[] => [
  { account: liability, debit: amount },
  { account: 'transfer_fee_expense', debit: transferFee },
  { account: 'paystack_cash', credit: round2(amount + transferFee) },
]
