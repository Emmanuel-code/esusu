import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAdmin, round2 } from '@/lib/api-helpers'

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req)
  if (auth.ok === false) return auth.response
  const supa = auth.supabase
  try {
    const [usersRes, groupsRes, pendingRes, txRes, revenueRes, logsRes] = await Promise.all([
      supa.from('users').select('id', { count: 'exact', head: true }),
      supa.from('groups').select('id', { count: 'exact', head: true }).eq('cycle_status', 'active'),
      supa.from('users').select('id', { count: 'exact', head: true }).eq('verification_status', 'pending'),
      supa.from('transactions').select('amount,type').eq('status', 'success'),
      supa.from('platform_revenue').select('amount, type'),
      supa.from('group_logs').select('*, group:groups(name)').order('created_at', { ascending: false }).limit(5),
    ])

    const sum = (types: string[]) => round2((txRes.data ?? [])
      .filter(t => types.includes(t.type))
      .reduce((s, t) => s + Number(t.amount), 0))
    const contributionsIn = sum(['contribution', 'collateral', 'late_fee'])
    const paidOut = sum(['withdrawal', 'payout'])
    // Honest figure: cash taken in from members minus cash paid back
    // out. Premium subscriptions are platform revenue, not member cash.
    const totalLiquidity = round2(contributionsIn - paidOut)

    const revs = revenueRes.data ?? []
    const totalRevenue = round2(revs.reduce((s, r) => s + Number(r.amount), 0))
    const commissionRevenue = round2(revs.filter(r => r.type === 'commission').reduce((s, r) => s + Number(r.amount), 0))
    const premiumRevenue = round2(revs.filter(r => r.type === 'premium').reduce((s, r) => s + Number(r.amount), 0))

    return apiOk({
      totalUsers: usersRes.count ?? 0,
      activeGroups: groupsRes.count ?? 0,
      pendingVerifications: pendingRes.count ?? 0,
      totalLiquidity,
      liquidityLabel: 'Member cash held (contributions + collateral + late fees − withdrawals − payouts)',
      liquidityBreakdown: { contributionsIn, paidOut },
      revenue: { total: totalRevenue, commission: commissionRevenue, premium: premiumRevenue },
      recentLogs: logsRes.data ?? [],
    })
  } catch (error) {
    console.error('[Admin Overview]', error)
    return apiErr('Failed to fetch admin overview', 500)
  }
}
