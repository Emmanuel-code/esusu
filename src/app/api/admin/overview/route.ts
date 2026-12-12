import { NextRequest } from 'next/server'
import { apiOk, apiErr, requireAuth } from '@/lib/api-helpers'

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth.ok === false) return auth.response

  // Ensure admin check
  const { data: adminUser } = await auth.supabase.from('users').select('is_admin').eq('id', auth.userId).single()
  if (!adminUser?.is_admin) {
    return apiErr('Unauthorized: Admin access required', 403)
  }

  const supa = auth.supabase
 
  // Fetch aggregate data safely
  try {
    const [usersRes, groupsRes, pendingRes, liquidityRes, revenueRes] = await Promise.all([
      supa.from('users').select('id', { count: 'exact', head: true }),
      supa.from('groups').select('id', { count: 'exact', head: true }).eq('cycle_status', 'active'),
      supa.from('users').select('id', { count: 'exact', head: true }).eq('verification_status', 'pending'),
      supa.from('transactions').select('amount').eq('status', 'success').eq('type', 'contribution'),
      supa.from('platform_revenue').select('amount, type')
    ])

    const totalUsers = usersRes.count ?? 0
    const activeGroups = groupsRes.count ?? 0
    const pendingVerifications = pendingRes.count ?? 0
    
    // Sum of all successful contributions
    const totalLiquidity = (liquidityRes.data ?? []).reduce((sum, tx) => sum + Number(tx.amount), 0)

    // Revenue Breakdown
    const revs = revenueRes.data ?? []
    const totalRevenue = revs.reduce((sum, r) => sum + Number(r.amount), 0)
    const commissionRevenue = revs.filter(r => r.type === 'commission').reduce((sum, r) => sum + Number(r.amount), 0)
    const premiumRevenue = revs.filter(r => r.type === 'premium').reduce((sum, r) => sum + Number(r.amount), 0)

    // Recent system logs
    const { data: recentLogs } = await supa.from('group_logs')
      .select('*, group:groups(name)')
      .order('created_at', { ascending: false })
      .limit(5)

    return apiOk({
      totalUsers,
      activeGroups,
      pendingVerifications,
      totalLiquidity,
      revenue: {
        total: totalRevenue,
        commission: commissionRevenue,
        premium: premiumRevenue
      },
      recentLogs: recentLogs ?? []
    })
  } catch (error) {
    console.error('[Admin Overview]', error)
    return apiErr('Failed to fetch admin overview', 500)
  }
}
