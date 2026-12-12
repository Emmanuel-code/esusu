import { NextRequest, NextResponse } from 'next/server'
import { createServiceSupabase } from '@/lib/supabase/service'
import { Paystack } from '@/lib/services'

// Redirect/display ONLY. This route must never mutate a transaction:
// crediting is the webhook's job (it verifies signature + amount and
// claims pending→processing→success). Mutating here races the webhook
// and can eat the credit.
export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const ref = url.searchParams.get('ref') ?? url.searchParams.get('reference') ?? ''
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || url.origin).replace(/\/$/, '')
  if (!ref || ref.length > 80) return NextResponse.redirect(`${appUrl}/home?payment=cancelled`)

  let display = 'pending'
  let groupId: string | null = null
  try {
    const supa = createServiceSupabase()
    const { data: tx } = await supa.from('transactions')
      .select('group_id,amount,status,metadata').eq('provider_reference', ref).maybeSingle()
    if (tx) {
      groupId = tx.group_id
      if (tx.status === 'success') display = 'success'
      else if (tx.status === 'failed') display = 'failed'
      else {
        // Ask Paystack for display purposes only; trust nothing from
        // the query string and write nothing back.
        const ps = await Paystack.verifyTransaction(ref).catch(() => null)
        if (ps?.status === 'success' && ps.currency === 'GHS' &&
            ps.amount === Math.round(Number((tx.metadata as any)?.chargeTotal ?? tx.amount) * 100)) display = 'success'
        else if (ps && ['failed', 'abandoned', 'reversed'].includes(ps.status)) display = 'failed'
      }
    }
  } catch (e) {
    console.error('[payment/callback]', e)
  }
  const dest = groupId
    ? `${appUrl}/groups/${groupId}?payment=${display}&ref=${encodeURIComponent(ref)}`
    : `${appUrl}/home?payment=${display}&ref=${encodeURIComponent(ref)}`
  return NextResponse.redirect(dest)
}
