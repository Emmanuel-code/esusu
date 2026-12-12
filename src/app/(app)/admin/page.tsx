'use client'
import { useAdminOverview } from '@/hooks'
import { Spin } from '@/components/ui'
import { useRouter } from 'next/navigation'

const C = { card: '#111827', border: '#1e2a3a', teal: '#00c9a7', text: '#e8ecff', sub: '#7a8aaa', muted: '#94a8cc', gold: '#f5a623' }

function MetricCard({ title, val, icon, sub, color = C.teal }: { title: string; val: string | number; icon: string; sub?: string; color?: string }) {
  return (
    <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 20, padding: 24, display: 'flex', flexDirection: 'column', position: 'relative', overflow: 'hidden' }}>
      <div style={{ position: 'absolute', right: -20, top: -20, fontSize: 100, opacity: 0.03 }}>{icon}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <div style={{ width: 40, height: 40, borderRadius: 12, background: `${color}15`, color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18 }}>{icon}</div>
        <div style={{ fontSize: 13, fontWeight: 700, color: C.sub, textTransform: 'uppercase', letterSpacing: '0.08em' }}>{title}</div>
      </div>
      <div style={{ fontSize: 36, fontWeight: 900, color: C.text, fontFamily: "'JetBrains Mono', monospace", letterSpacing: '-0.03em' }}>{val}</div>
      {sub && <div style={{ fontSize: 12, color: C.sub, marginTop: 8 }}>{sub}</div>}
    </div>
  )
}

function LogEntry({ log }: { log: any }) {
  const isFail = log.type === 'forfeit' || log.type === 'late_fee'
  const col = isFail ? '#ff4d6d' : C.teal
  return (
    <div style={{ display: 'flex', gap: 16, padding: '16px 0', borderBottom: `1px solid ${C.border}` }}>
      <div style={{ width: 10, height: 10, borderRadius: '50%', background: col, marginTop: 6, flexShrink: 0, boxShadow: `0 0 10px ${col}60` }} />
      <div>
        <div style={{ fontSize: 14, color: C.text, lineHeight: 1.5 }}>
          {log.group && <span style={{ fontWeight: 800, color: C.gold, marginRight: 8 }}>[{log.group.name}]</span>}
          {log.text}
        </div>
        <div style={{ fontSize: 11, color: C.sub, marginTop: 4 }}>
          {new Date(log.createdAt).toLocaleString()}
        </div>
      </div>
    </div>
  )
}

import { APP_MODE } from '@/lib/env'

export default function AdminOverviewPage() {
  const { data: raw, isLoading, error } = useAdminOverview()
  // API returns revenue too; lib type omits it (backend-owned)
  const data = raw as typeof raw & { revenue: { total: number; commission: number; premium: number } } | undefined
  const router = useRouter()

  if (isLoading) return <div style={{ padding: 40, textAlign: 'center' }}><Spin size={40} /></div>
  if (error || !data) return <div style={{ color: '#ff4d6d' }}>Failed to load metrics.</div>

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 32 }}>
        <div>
          <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:4 }}>
            <h1 style={{ fontSize: 32, fontWeight: 900, color: C.text, margin: 0, letterSpacing: '-0.02em' }}>System Overview</h1>
            <div style={{ background: APP_MODE === 'production' ? `${C.teal}15` : `${C.gold}15`, color: APP_MODE === 'production' ? C.teal : C.gold, border: `1px solid ${APP_MODE === 'production' ? C.teal : C.gold}30`, borderRadius:6, padding:'2px 8px', fontSize:10, fontWeight:900, textTransform:'uppercase' }}>
              {APP_MODE}
            </div>
          </div>
          <p style={{ color: C.sub, marginTop: 4 }}>Metrics across all Susu groups, refreshed periodically.</p>
        </div>
      </div>

      {/* Metrics Grid */}
      <div className="stat-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 20, marginBottom: 40 }}>
        <MetricCard title="System Liquidity" val={`GHS ${data.totalLiquidity.toLocaleString()}`} icon="💰" color="#22d17a" sub="Total successful contributions" />
        <MetricCard title="Platform Revenue" val={`GHS ${data.revenue.total.toLocaleString()}`} icon="🔥" color={C.gold} sub={`${((data.revenue.commission / (data.revenue.total || 1)) * 100).toFixed(0)}% from commissions`} />
        <MetricCard title="Premium Income" val={`GHS ${data.revenue.premium.toLocaleString()}`} icon="⭐" color="#a78bfa" />
        <MetricCard title="Total Users" val={data.totalUsers} icon="👥" color={C.teal} />
        <MetricCard title="Active Groups" val={data.activeGroups} icon="◈" color={C.teal} />
        
        <button type="button" onClick={() => router.push('/admin/verify')} aria-label="Review pending verifications" style={{ gridColumn: 'span 2', cursor: 'pointer', background: 'none', border: 'none', padding: 0, textAlign: 'left', fontFamily: 'inherit' }}>
          <MetricCard title="Pending Review" val={data.pendingVerifications} icon="🛡️" color={data.pendingVerifications > 0 ? '#ff8c42' : C.sub} sub="ID documents awaiting manual review" />
        </button>
      </div>

      {/* Recent Activity */}
      <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 20, padding: 24 }}>
        <h2 style={{ fontSize: 16, fontWeight: 800, color: C.text, marginBottom: 20, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Recent System Events</h2>
        
        {data.recentLogs.length === 0 ? (
          <div style={{ padding: 30, textAlign: 'center', color: C.sub }}>No recent events.</div>
        ) : (
          <div>
            {data.recentLogs.map((log: any) => <LogEntry key={log.id} log={log} />)}
          </div>
        )}
      </div>
    </div>
  )
}
