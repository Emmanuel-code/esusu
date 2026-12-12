import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import axios from 'axios'
import { toGhanaLocalAccount } from '@/lib/phone'

const PS_BASE = 'https://api.paystack.co'
const PS_KEY = () => process.env.PAYSTACK_SECRET_KEY ?? ''
const PS_HDR = () => ({ Authorization: `Bearer ${PS_KEY()}`, 'Content-Type': 'application/json' })

/**
 * ambiguous=true means we cannot tell whether Paystack acted (network
 * error, timeout, 5xx). Callers must NOT mark such transfers failed —
 * the webhook / a later status check is the source of truth.
 */
export class PaystackError extends Error {
  ambiguous: boolean
  status?: number
  constructor(message: string, opts?: { ambiguous?: boolean; status?: number }) {
    super(message)
    this.ambiguous = opts?.ambiguous ?? false
    this.status = opts?.status
  }
}

async function psFetch(path: string, init?: RequestInit): Promise<any> {
  if (!PS_KEY()) throw new PaystackError('Paystack is not configured', { ambiguous: false })
  let r: Response
  try {
    r = await fetch(`${PS_BASE}${path}`, {
      ...init,
      headers: { ...PS_HDR(), ...(init?.headers ?? {}) },
      signal: AbortSignal.timeout(20000),
    })
  } catch (e) {
    throw new PaystackError(`Paystack network error: ${(e as Error).message}`, { ambiguous: true })
  }
  const json = await r.json().catch(() => null)
  if (!r.ok || json?.status === false) {
    // 4xx with a Paystack error body = definite rejection. 5xx / no body
    // = outcome unknown.
    const definite = r.status >= 400 && r.status < 500 && json?.status === false
    throw new PaystackError(json?.message ?? `Paystack ${r.status}`, { ambiguous: !definite, status: r.status })
  }
  return json.data
}

export const MOMO_CHARGE_CODES: Record<string, string> = {
  'MTN MoMo': 'mtn', 'Vodafone Cash': 'vodafone',
  'AirtelTigo Money': 'tigo', 'Orange Money': 'orange', 'Wave': 'wave',
}
export const MOMO_TRANSFER_CODES: Record<string, string> = {
  'MTN MoMo': 'MTN', 'Vodafone Cash': 'VOD', 'AirtelTigo Money': 'ATL',
  mtn: 'MTN', vodafone: 'VOD', tigo: 'ATL', MTN: 'MTN', VOD: 'VOD', ATL: 'ATL',
}

export const Paystack = {
  async initializeTransaction(o: {
    email: string; amount: number; currency: string; reference: string; callbackUrl: string
    channels: string[]; metadata: Record<string, unknown>
    mobileMoneyPhone?: string; mobileMoneyProvider?: string
  }) {
    const body: Record<string, unknown> = {
      email: o.email, amount: Math.round(o.amount * 100), currency: o.currency,
      reference: o.reference, callback_url: o.callbackUrl,
      channels: o.channels, metadata: o.metadata,
    }
    if (o.mobileMoneyPhone) body.mobile_money = { phone: o.mobileMoneyPhone, provider: o.mobileMoneyProvider ?? 'mtn' }
    return psFetch('/transaction/initialize', { method: 'POST', body: JSON.stringify(body) }) as Promise<{ authorization_url: string; access_code: string; reference: string }>
  },

  async verifyTransaction(reference: string) {
    return psFetch(`/transaction/verify/${encodeURIComponent(reference)}`)
  },

  /** Resolve a MoMo/bank account name (fraud name-match check). */
  async resolveAccount(o: { accountNumber: string; bankCode: string }) {
    return psFetch(`/bank/resolve?account_number=${encodeURIComponent(o.accountNumber)}&bank_code=${encodeURIComponent(o.bankCode)}`) as Promise<{ account_name?: string; account_number?: string }>
  },

  async initiateTransfer(o: { amount: number; recipient: string; reason: string; reference: string }) {
    return psFetch('/transfer', {
      method: 'POST',
      body: JSON.stringify({
        source: 'balance', amount: Math.round(o.amount * 100), currency: 'GHS',
        recipient: o.recipient, reason: o.reason, reference: o.reference,
      }),
    })
  },

  async createTransferRecipient(o: { type: string; name: string; accountNumber: string; bankCode: string; currency: string }) {
    return psFetch('/transferrecipient', {
      method: 'POST',
      body: JSON.stringify({
        type: o.type, name: o.name, account_number: o.accountNumber,
        bank_code: o.bankCode, currency: o.currency,
      }),
    }) as Promise<{ recipient_code: string }>
  },

  verifyWebhookSignature(payload: string, sig: string): boolean {
    const key = PS_KEY()
    if (!key || !sig) return false
    const hash = createHmac('sha512', key).update(payload).digest('hex')
    const a = Buffer.from(hash, 'utf8')
    const b = Buffer.from(sig, 'utf8')
    return a.length === b.length && timingSafeEqual(a, b)
  },
}

/**
 * Get (creating + persisting if needed) a Paystack transfer recipient
 * code for a saved payment method. Only Ghana MoMo methods can be
 * auto-registered — we store no bank code for bank methods, so those
 * fail honestly instead of guessing.
 */
export async function ensureTransferRecipient(
  supabase: any,
  pm: { id: string; type: string; provider: string; number: string; paystack_authorization_code?: string | null },
  accountName: string,
): Promise<string> {
  if (pm.paystack_authorization_code) return pm.paystack_authorization_code
  if (pm.type !== 'momo') {
    throw new PaystackError('Only mobile money payment methods can receive transfers right now. Add a MoMo method and make it your default.', { ambiguous: false })
  }
  const accountNumber = toGhanaLocalAccount(pm.number)
  if (!accountNumber) {
    throw new PaystackError('Your saved MoMo number is not a valid Ghana number. Update your payment method.', { ambiguous: false })
  }
  const bankCode = MOMO_TRANSFER_CODES[pm.provider]
  if (!bankCode) {
    throw new PaystackError(`Unsupported MoMo provider: ${pm.provider}`, { ambiguous: false })
  }
  const r = await Paystack.createTransferRecipient({
    type: 'mobile_money', name: accountName || 'Susu Member',
    accountNumber, bankCode, currency: 'GHS',
  })
  await supabase.from('payment_methods')
    .update({ paystack_authorization_code: r.recipient_code }).eq('id', pm.id)
  return r.recipient_code
}

// ── Africa's Talking (OTP + reminder SMS) ─────────────────
export const AfricasTalking = {
  async sendSms(to: string, message: string) {
    const username = process.env.AFRICAS_TALKING_USERNAME || 'sandbox'
    const apiKey = process.env.AFRICAS_TALKING_API_KEY
    if (!apiKey) throw new Error("Africa's Talking is not configured")
    if (process.env.NODE_ENV === 'production' && username === 'sandbox')
      throw new Error("Africa's Talking sandbox credentials cannot send SMS in production; set a live AFRICAS_TALKING_USERNAME")
    const base = username === 'sandbox'
      ? 'https://api.sandbox.africastalking.com/version1'
      : 'https://api.africastalking.com/version1'
    try {
      const r = await axios.post(`${base}/messaging`,
        new URLSearchParams({ username, to, message }).toString(),
        {
          headers: {
            apiKey,
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          timeout: 10000,
        },
      )
      return r.data
    } catch (err: any) {
      console.error('[AT] SMS error:', err.response?.data || err.message)
      throw new Error(`Africa's Talking error: ${err.message}`)
    }
  },
}

export const SmsService = {
  sendPaymentReminders(members: { phone: string; name: string; groupName: string; amount: number; dueDate: string }[]) {
    return Promise.allSettled(members.map(m =>
      AfricasTalking.sendSms(
        m.phone,
        `Hi ${m.name.split(' ')[0]}, your Susu contribution of GHS ${m.amount} for "${m.groupName}" is due ${m.dueDate}. Pay via the app to avoid a late fee.`,
      ),
    ))
  },
}

export const generateReference = (prefix = 'SUU') =>
  `${prefix}-${Date.now().toString(36).toUpperCase()}-${randomBytes(6).toString('hex').toUpperCase()}`
