import { NextRequest, NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'
import { createServiceSupabase } from '@/lib/supabase/service'

// Smile Identity is NOT integrated: ID verification is manual admin
// review (POST /api/users/verify-id → /api/admin/verify-user). This
// endpoint only accepts callbacks signed with SMILE_WEBHOOK_SECRET
// (HMAC-SHA256 hex of the raw body in x-smile-signature) so a future
// provider integration can be switched on by setting that env var.
// Unconfigured → honest 503, never unauthenticated status changes.
export async function POST(req: NextRequest) {
  const secret = process.env.SMILE_WEBHOOK_SECRET
  if (!secret) return new NextResponse('ID verification webhook not configured; manual review is in use', { status: 503 })

  const raw = await req.text()
  const sig = req.headers.get('x-smile-signature') ?? ''
  const expected = createHmac('sha256', secret).update(raw).digest('hex')
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(sig, 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return new NextResponse('Unauthorized', { status: 401 })
  }

  let body: any
  try { body = JSON.parse(raw) } catch { return new NextResponse('Bad JSON', { status: 400 }) }
  const jobId = body.job_id ?? body.SmileJobID
  if (!jobId || typeof jobId !== 'string') return new NextResponse('Missing job_id', { status: 400 })

  const status: 'verified' | 'rejected' | null =
    body.status === 'verified' || body.ResultCode === '1012' ? 'verified'
    : body.status === 'rejected' ? 'rejected'
    : null
  if (!status) return new NextResponse('Ignored: unrecognised result', { status: 200 })

  const supa = createServiceSupabase()
  const { data: user } = await supa.from('users').select('id')
    .eq('smile_reference', jobId).maybeSingle()
  if (!user) return new NextResponse('User not found', { status: 404 })

  await supa.from('users').update({ verification_status: status }).eq('id', user.id)
  if (status === 'verified') {
    await supa.rpc('recalculate_trust_score', { p_user_id: user.id })
    await supa.from('notifications').insert({
      user_id: user.id, type: 'system', title: '✅ Identity Verified',
      body: 'Your ID has been verified. Your trust score has been updated.',
    })
  } else {
    await supa.from('notifications').insert({
      user_id: user.id, type: 'system', title: '❌ Verification Failed',
      body: 'We could not verify your ID. Please try again with a clearer document photo.',
    })
  }
  return new NextResponse('OK', { status: 200 })
}
