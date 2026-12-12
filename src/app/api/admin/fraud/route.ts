import { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiOk, apiErr, requireAdmin } from '@/lib/api-helpers'
import { audit, notify } from '@/lib/failsafe-server'

// Admin fraud review: open flags + payout holds + recent audit log.
// Releasing a hold is a reviewed, reasoned, audit-logged action —
// the fraud minimums themselves cannot be switched off.
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase
  const [flags, holds, log] = await Promise.all([
    supa.from('fraud_flags').select('*, users(name,phone)').eq('status', 'open')
      .order('created_at', { ascending: false }).limit(50),
    supa.from('payout_holds').select('*, users(name,phone)').eq('status', 'open')
      .order('created_at', { ascending: false }).limit(50),
    supa.from('admin_audit_log').select('*')
      .order('created_at', { ascending: false }).limit(50),
  ])
  return apiOk({
    flags: flags.data ?? [], holds: holds.data ?? [], auditLog: log.data ?? [],
  })
}

const schema = z.object({
  holdId: z.string().uuid().optional(),
  flagId: z.string().uuid().optional(),
  action: z.enum(['release', 'reject', 'dismiss', 'actioned', 'hold_account', 'unhold_account']),
  userId: z.string().uuid().optional(),
  reason: z.string().trim().min(3).max(300),
})

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase
  const p = schema.safeParse(await req.json().catch(() => null))
  if (!p.success) return apiErr(p.error.issues[0].message, 400)
  const { holdId, flagId, action, userId, reason } = p.data
  const now = new Date().toISOString()

  if (action === 'hold_account' || action === 'unhold_account') {
    if (!userId) return apiErr('userId required', 400)
    const hold = action === 'hold_account'
    await supa.from('users').update({
      fraud_hold: hold, fraud_hold_reason: hold ? reason : null, updated_at: now,
    }).eq('id', userId)
    await notify(supa, userId, 'system', hold ? 'Account on hold' : 'Account hold lifted',
      hold ? `Your account is on hold: ${reason}. Contact support via the Support page.`
           : 'Your account hold has been lifted after review.')
    await audit(supa, auth.userId, action, { targetType: 'user', targetId: userId, reason })
    return apiOk({ done: true })
  }

  if (holdId) {
    if (action !== 'release' && action !== 'reject')
      return apiErr('Hold action must be release or reject', 400)
    const { data: hold } = await supa.from('payout_holds').update({
      status: action === 'release' ? 'released' : 'rejected',
      resolved_by: auth.userId, resolved_at: now, resolution: reason,
    }).eq('id', holdId).eq('status', 'open').select('*').maybeSingle()
    if (!hold) return apiErr('Open hold not found', 404)
    await notify(supa, hold.user_id, 'system',
      action === 'release' ? 'Payout hold released' : 'Payout hold upheld',
      action === 'release'
        ? `Your payout hold was released after review: ${reason}. You can retry the payout.`
        : `Your payout hold was upheld after review: ${reason}. Contact support via the Support page.`)
    await audit(supa, auth.userId, `payout_hold_${action}`, {
      targetType: 'payout_hold', targetId: holdId, groupId: hold.group_id ?? undefined, reason,
    })
    return apiOk({ done: true })
  }

  if (flagId) {
    if (action !== 'dismiss' && action !== 'actioned')
      return apiErr('Flag action must be dismiss or actioned', 400)
    const { data: flag } = await supa.from('fraud_flags').update({
      status: action, resolved_by: auth.userId, resolved_at: now, resolution: reason,
    }).eq('id', flagId).eq('status', 'open').select('id').maybeSingle()
    if (!flag) return apiErr('Open flag not found', 404)
    await audit(supa, auth.userId, `fraud_flag_${action}`, {
      targetType: 'fraud_flag', targetId: flagId, reason,
    })
    return apiOk({ done: true })
  }

  return apiErr('holdId, flagId or userId required', 400)
}
