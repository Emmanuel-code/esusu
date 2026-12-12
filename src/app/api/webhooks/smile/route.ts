import { NextRequest, NextResponse } from 'next/server'
import { createServiceSupabase } from '@/lib/supabase/service'
import { SmileIdentity } from '@/lib/services'

export async function POST(req: NextRequest) {
  const supa = createServiceSupabase()
  try {
    const body = await req.json()
    const jobId = body.job_id ?? body.SmileJobID
    if (!jobId) return new NextResponse('Missing job_id', { status: 400 })
    const resultCode = body.ResultCode ?? body.result_code ?? '9999'
    const status = SmileIdentity.resultToStatus(resultCode)
    // Find user by smile_reference
    const { data: user } = await supa.from('users').select('id,name').eq('smile_reference', jobId).maybeSingle()
    if (!user) return new NextResponse('User not found', { status: 404 })
    await supa.from('users').update({ verification_status: status }).eq('id', user.id)
    if (status === 'verified') {
      await supa.rpc('recalculate_trust_score', { p_user_id: user.id }).catch(console.error)
      await supa.from('notifications').insert({
        user_id: user.id, type: 'system', title: '✅ Identity Verified',
        body: 'Your ID has been verified. Your trust score has been updated.',
      })
    } else if (status === 'rejected') {
      await supa.from('notifications').insert({
        user_id: user.id, type: 'system', title: '❌ Verification Failed',
        body: 'We could not verify your ID. Please try again with a clearer document photo.',
      })
    }
    return new NextResponse('OK', { status: 200 })
  } catch (e) {
    console.error('[Smile webhook]', e)
    return new NextResponse('Error', { status: 500 })
  }
}
