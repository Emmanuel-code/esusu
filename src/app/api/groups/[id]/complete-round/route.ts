import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response
  const { data:group } = await auth.supabase.from('groups').select('*').eq('id', params.id).single()
  if (!group) return apiErr('Group not found', 404)
  if (group.created_by !== auth.userId) return apiErr('Only admin can complete rounds', 403)
  if (group.cycle_status !== 'active') return apiErr('Group is not in active cycle', 400)
  const { roundId } = await req.json().catch(()=>({}))
   const { data:round } = await auth.supabase.from('rounds')
    .select('*, group_members!collector_id(id, user_id, users(name))')
    .eq(roundId ? 'id' : 'round_number', roundId ?? group.current_round)
    .eq('group_id', params.id).single()
  if (!round) return apiErr('Round not found', 404)

  const collector = round.group_members as any
  const isPremium = collector.is_premium || false
  const feePercent = Number(group.platform_fee_percent ?? 2.0)
  
  // Calculate pot (active members who aren't waitlisted)
  const { data: activeMembers } = await auth.supabase.from('group_members')
    .select('id').eq('group_id', params.id).eq('status', 'active').eq('waitlist', false)
  const memberCount = activeMembers?.length ?? 0
  const grossPot = Number(group.amount) * memberCount
  const commission = isPremium ? 0 : (grossPot * (feePercent / 100))
  const netPayout = grossPot - commission

  // 1. Mark round as paid out
  await auth.supabase.from('rounds').update({ 
    status: 'paid_out', 
    payout_date: new Date().toISOString().split('T')[0],
    total_pot: grossPot
  }).eq('id', round.id)

  // 2. Update collector status
  await auth.supabase.from('group_members').update({ has_collected: true }).eq('id', collector.id)

  // 3. Record Platform Revenue if there's a commission
  if (commission > 0) {
    await auth.supabase.from('platform_revenue').insert({
      type: 'commission',
      amount: commission,
      source_user_id: collector.user_id,
      source_group_id: params.id,
      metadata: { roundNumber: round.round_number, grossPot, feePercent }
    })
  }

  // 4. Progress cycle
  await auth.supabase.rpc('advance_to_next_round', { p_group_id: params.id })

  // 5. Notify user of net payout
  await auth.supabase.from('notifications').insert({
    user_id: collector.user_id, 
    type: 'payout',
    title: '💰 Round Complete!',
    body: `Round ${round.round_number} complete. Your payout of GHS ${netPayout.toLocaleString()} ${commission > 0 ? `(after ${feePercent}% platform fee)` : '(0% fee for Premium)'} is being processed.`,
  })

  return apiOk({ completed: true, nextRound: group.current_round + 1, netPayout, commission })
}
