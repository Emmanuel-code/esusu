const PS_BASE = 'https://api.paystack.co'
const PS_KEY = () => process.env.PAYSTACK_SECRET_KEY!
const PS_HDR = () => ({ Authorization: `Bearer ${PS_KEY()}`, 'Content-Type': 'application/json' })

const MOMO_CODES: Record<string, string> = {
  'MTN MoMo': 'mtn', 'Vodafone Cash': 'vodafone',
  'AirtelTigo Money': 'tigo', 'Orange Money': 'orange', 'Wave': 'wave',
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
    const r = await fetch(`${PS_BASE}/transaction/initialize`,
      { method: 'POST', headers: PS_HDR(), body: JSON.stringify(body) })
    if (!r.ok) throw new Error(`Paystack init ${r.status}`)
    return (await r.json()).data as { authorization_url: string; access_code: string; reference: string }
  },

  async verifyTransaction(reference: string) {
    const r = await fetch(`${PS_BASE}/transaction/verify/${reference}`, { headers: PS_HDR() })
    if (!r.ok) throw new Error(`Paystack verify ${r.status}`)
    return (await r.json()).data
  },

  async initiateTransfer(o: { amount: number; recipient: string; reason: string; reference: string }) {
    const r = await fetch(`${PS_BASE}/transfer`, {
      method: 'POST', headers: PS_HDR(),
      body: JSON.stringify({
        source: 'balance', amount: Math.round(o.amount * 100),
        recipient: o.recipient, reason: o.reason, reference: o.reference
      })
    })
    if (!r.ok) throw new Error(`Paystack transfer ${r.status}`)
    return (await r.json()).data
  },

  async createTransferRecipient(o: { type: string; name: string; accountNumber: string; bankCode: string; currency: string }) {
    const r = await fetch(`${PS_BASE}/transferrecipient`, {
      method: 'POST', headers: PS_HDR(),
      body: JSON.stringify({
        type: o.type, name: o.name, account_number: o.accountNumber,
        bank_code: o.bankCode, currency: o.currency
      })
    })
    if (!r.ok) throw new Error(`Paystack recipient ${r.status}`)
    return (await r.json()).data as { recipient_code: string }
  },

  verifyWebhookSignature(payload: string, sig: string): boolean {
    const crypto = require('crypto')
    const hash = crypto.createHmac('sha512', PS_KEY()).update(payload).digest('hex')
    return hash === sig
  },
}

// ── Twilio ────────────────────────────────────────────────
const TW_HDR = () => ({
  Authorization: 'Basic ' + Buffer.from(
    `${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`
  ).toString('base64'),
  'Content-Type': 'application/x-www-form-urlencoded',
})

export const TwilioVerify = {
  async sendOtp(phone: string) {
    const r = await fetch(
      `https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SERVICE_SID}/Verifications`,
      { method: 'POST', headers: TW_HDR(), body: new URLSearchParams({ To: phone, Channel: 'sms' }) }
    )
    if (!r.ok) { const e = await r.json(); throw new Error(e.message) }
    return r.json() as Promise<{ sid: string; status: string }>
  },

  async verifyOtp(phone: string, code: string) {
    const r = await fetch(
      `https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SERVICE_SID}/VerificationCheck`,
      { method: 'POST', headers: TW_HDR(), body: new URLSearchParams({ To: phone, Code: code }) }
    )
    if (!r.ok) { const e = await r.json(); throw new Error(e.message) }
    return r.json() as Promise<{ status: 'approved' | 'pending' | 'canceled' }>
  },

  async sendSms(to: string, message: string) {
    const r = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Messages.json`,
      {
        method: 'POST',
        headers: TW_HDR(),
        body: new URLSearchParams({ To: to, From: process.env.TWILIO_PHONE_NUMBER!, Body: message })
      }
    )
    if (!r.ok) { const e = await r.json(); throw new Error(e.message) }
    return r.json()
  },
}

// ── Africa's Talking ──────────────────────────────────────
const AT_USER = process.env.AFRICAS_TALKING_USERNAME || 'sandbox'
const AT_API_KEY = process.env.AFRICAS_TALKING_API_KEY!
const AT_BASE = AT_USER === 'sandbox'
  ? 'https://api.sandbox.africastalking.com/version1'
  : 'https://api.africastalking.com/version1'

import axios from 'axios'

export const AfricasTalking = {
  async sendSms(to: string, message: string) {
    try {
      const r = await axios.post(`${AT_BASE}/messaging`, 
        new URLSearchParams({ username: AT_USER, to, message }).toString(),
        {
          headers: {
            'apiKey': AT_API_KEY,
            'Accept': 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          timeout: 10000,
        }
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
        `Hi ${m.name.split(' ')[0]}, your Susu contribution of GHS ${m.amount} for "${m.groupName}" is due ${m.dueDate}. Pay via the app to avoid a late fee.`
      )
    ))
  },
}


export const generateReference = (prefix = 'SUU') =>
  `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
