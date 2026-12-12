import { NextRequest, NextResponse } from 'next/server'
import { createServiceSupabase } from '@/lib/supabase/service'
import { SmsService } from '@/lib/services'

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return new NextResponse('Unauthorized', { status: 401 })

  const supa = createServiceSupabase()
  const today = new Date().toISOString().split('T')[0]
  const stats = { lateFeesApplied: 0, remindersSent: 0, premiumExpired: 0 }
 
  // ── 1. Apply late fees ────────────────────────────────────
  // Fetch contributions where due_date has passed, amount_paid < amount_due, no late fee yet
  const { data: rounds } = await supa.from('rounds').select('id,group_id,due_date,groups(amount,late_fee,grace_days)')
    .eq('status', 'open').lt('due_date', today)
  for (const round of rounds ?? []) {
    const g = round.groups as any
    const graceDue = new Date(round.due_date)
    graceDue.setDate(graceDue.getDate() + (g.grace_days ?? 5))
    if (new Date() <= graceDue) continue // still in grace period
    // Find members who haven't paid in full and haven't had late fee applied
    const { data: contribs } = await supa.from('round_contributions')
      .select('id,member_id,amount_due,amount_paid,late_fee_applied,members:group_members(user_id,status)')
      .eq('round_id', round.id).eq('is_exempt', false)
    for (const c of contribs ?? []) {
      const m = (c as any).members
      if (!m || m.status !== 'active') continue
      if (Number(c.amount_paid) >= Number(c.amount_due)) continue // paid
      if (Number(c.late_fee_applied) > 0) continue // already charged
      await supa.from('round_contributions').update({ late_fee_applied: g.late_fee ?? 0 }).eq('id', c.id)
      await supa.from('notifications').insert({
        user_id: m.user_id, type: 'reminder',
        title: '⏰ Late Fee Applied',
        body: `A late fee of GHS ${g.late_fee} has been added to your contribution for this round.`,
      })
      stats.lateFeesApplied++
    }
  }

  // ── 2. Payment reminders ──────────────────────────────────
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  const tomorrowStr = tomorrow.toISOString().split('T')[0]
  const recentThreshold = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  const { data: dueContribs } = await supa.from('round_contributions')
    .select('id,amount_due,amount_paid,due_date,member_id,group_members(user_id,groups(name,amount)),round_id')
    .eq('due_date', tomorrowStr).eq('is_exempt', false)
  
  const reminderBatch: { phone: string; name: string; groupName: string; amount: number; dueDate: string }[] = []
  
  for (const c of dueContribs ?? []) {
    if (Number(c.amount_paid) >= Number(c.amount_due)) continue
    const gm = (c as any).group_members
    if (!gm) continue
    
    const { data: user } = await supa.from('users')
      .select('name,phone,last_seen_at')
      .eq('id', gm.user_id)
      .single()
    
    if (!user?.phone) continue

    // Always send In-App Notification
    await supa.from('notifications').insert({
      user_id: gm.user_id, type: 'reminder', title: '🔔 Payment Due Tomorrow',
      body: `Your GHS ${gm.groups?.amount ?? 0} contribution for "${gm.groups?.name}" is due tomorrow.`,
    })

    // Hybrid: Only batch for SMS if user hasn't been seen recently (last 24h)
    const isRecentlyActive = user.last_seen_at && user.last_seen_at > recentThreshold
    if (!isRecentlyActive) {
      reminderBatch.push({ 
        phone: user.phone, 
        name: user.name ?? 'Member', 
        groupName: gm.groups?.name ?? 'your group', 
        amount: gm.groups?.amount ?? 0, 
        dueDate: 'tomorrow' 
      })
    }
    
    stats.remindersSent++
  }
  
  if (reminderBatch.length > 0) {
    await SmsService.sendPaymentReminders(reminderBatch).catch(err => {
      console.error('[CRON] SMS Batch error:', err)
    })
  }

  // ── 3. Expire premium subscriptions ──────────────────────
  const { data: expiredUsers } = await supa.from('users')
    .select('id').eq('is_premium', true).lt('premium_expires_at', new Date().toISOString())
  for (const u of expiredUsers ?? []) {
    await supa.from('users').update({ is_premium: false, premium_plan: null }).eq('id', u.id)
    await supa.from('group_members').update({ is_premium: false }).eq('user_id', u.id)
    await supa.from('notifications').insert({
      user_id: u.id, type: 'system', title: 'Premium Expired',
      body: 'Your Susu Premium subscription has expired. Renew to keep early withdrawal access.',
    })
    stats.premiumExpired++
  }

  // ── 4. Auto-start groups that are full ────────────────────
  const { data: fillingGroups } = await supa.from('groups').select('id,max_members').eq('cycle_status', 'filling')
  for (const g of fillingGroups ?? []) {
    const { count, error: countErr } = await supa.from('group_members')
      .select('id', { count: 'exact', head: true })
      .eq('group_id', g.id).eq('status', 'active').eq('waitlist', false)

    if (countErr) {
      console.error(`[CRON] Count error for group ${g.id}:`, countErr)
      continue
    }

    if ((count ?? 0) >= g.max_members) {
      const { error } = await supa.rpc('maybe_start_group', { p_group_id: g.id })
      if (error) console.error('RPC Error:', error)
    }
  }

  console.log('[CRON daily]', stats)
  return NextResponse.json({ ok: true, ...stats })
}
