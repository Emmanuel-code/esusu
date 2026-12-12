import { NextRequest, NextResponse } from 'next/server'
import { createServiceSupabase } from '@/lib/supabase/service'
import { Paystack } from '@/lib/services'

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const ref = url.searchParams.get('ref') ?? url.searchParams.get('reference') ?? ''
  const appUrl = process.env.NEXT_PUBLIC_APP_URL!
  if (!ref) return NextResponse.redirect(`${appUrl}/home?payment=cancelled`)
  const supa = createServiceSupabase()
  try {
    const ps = await Paystack.verifyTransaction(ref)
    if (ps.status !== 'success')
      return NextResponse.redirect(`${appUrl}/home?payment=failed&ref=${ref}`)
    await supa.from('transactions').update({ status: 'success', confirmed_at: new Date().toISOString() })
      .eq('provider_reference', ref).eq('status', 'pending')
    const { data: tx } = await supa.from('transactions').select('group_id,type').eq('provider_reference', ref).single()
    if (tx?.group_id) return NextResponse.redirect(`${appUrl}/groups/${tx.group_id}?payment=success&ref=${ref}`)
    return NextResponse.redirect(`${appUrl}/home?payment=success&ref=${ref}`)
  } catch (e) {
    console.error('[payment/callback]', e)
    return NextResponse.redirect(`${appUrl}/home?payment=error&ref=${ref}`)
  }
}
