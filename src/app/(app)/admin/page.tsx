'use client'
import { useAdminOverview } from '@/hooks'
import { useEffect, useState } from 'react'
import { adminApi } from '@/lib/api'
import { useStore } from '@/store'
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

      <FraudSection />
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


function FraudSection() {
  const { addToast } = useStore()
  const [data, setData] = useState<{ flags: any[]; holds: any[]; auditLog: any[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () => adminApi.fraud().then(r => { if (r.data) setData(r.data as any) })
  useEffect(() => { load() }, [])
  const act = async (payload: any) => {
    const reason = window.prompt('Reason (required, written to the audit log):')
    if (!reason?.trim()) return
    setBusy(true)
    const res: any = await adminApi.fraudAction({ ...payload, reason: reason.trim() })
    setBusy(false)
    if (res.error) addToast(res.error, 'error'); else { addToast('Done', 'success'); load() }
  }
  if (!data) return null
  const openFlags = data.flags.filter((f: any) => f.status === 'open')
  const openHolds = data.holds.filter((h: any) => h.status === 'open')
  const btn = (label: string, payload: any, color: string) => (
    <button key={label} disabled={busy} onClick={() => act(payload)}
      style={{ background: 'none', border: `1px solid ${color}`, color, borderRadius: 8, padding: '4px 10px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>{label}</button>
  )
  return (
    <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 20, padding: 24, marginBottom: 40 }}>
      <h2 style={{ fontSize: 16, fontWeight: 800, color: C.text, marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
        Fraud flags ({openFlags.length} open) · Payout holds ({openHolds.length} open)
      </h2>
      <p style={{ fontSize: 12, color: C.sub, marginBottom: 16 }}>Every action needs a reason and is audit-logged. Holds are shown to the user with the reason — never silent.</p>
      {openFlags.length === 0 && openHolds.length === 0 && <div style={{ color: C.sub, fontSize: 13, marginBottom: 16 }}>Nothing open.</div>}
      {openHolds.map((h: any) => (
        <div key={h.id} style={{ borderBottom: `1px solid ${C.border}`, padding: '12px 0' }}>
          <div style={{ fontSize: 13, color: C.text, fontWeight: 700 }}>Payout hold · GHS {Number(h.amount).toLocaleString()} · {h.user?.name ?? h.user_id}</div>
          <div style={{ fontSize: 12, color: C.sub, margin: '4px 0 8px' }}>{h.reason}</div>
          <div style={{ display: 'flex', gap: 8 }}>{btn('Release hold', { holdId: h.id, action: 'release' }, C.teal)}{btn('Reject payout', { holdId: h.id, action: 'reject' }, '#ff4d6d')}</div>
        </div>
      ))}
      {openFlags.map((f: any) => (
        <div key={f.id} style={{ borderBottom: `1px solid ${C.border}`, padding: '12px 0' }}>
          <div style={{ fontSize: 13, color: C.text, fontWeight: 700 }}>{f.kind} · {f.user?.name ?? f.user_id ?? '—'}</div>
          <div style={{ fontSize: 12, color: C.sub, margin: '4px 0 8px' }}>{f.detail}</div>
          <div style={{ display: 'flex', gap: 8 }}>
            {btn('Dismiss', { flagId: f.id, action: 'dismiss' }, C.sub)}
            {btn('Actioned', { flagId: f.id, action: 'actioned' }, C.teal)}
            {f.user_id && btn('Hold account', { flagId: f.id, action: 'hold_account' }, C.gold)}
          </div>
        </div>
      ))}
      <h3 style={{ fontSize: 13, fontWeight: 800, color: C.text, margin: '20px 0 8px' }}>Admin audit log (latest)</h3>
      {data.auditLog.slice(0, 15).map((a: any) => (
        <div key={a.id} style={{ fontSize: 12, color: C.sub, padding: '5px 0', borderBottom: `1px solid ${C.border}` }}>
          {new Date(a.created_at).toLocaleString()} · {a.actor?.name ?? a.actor_id} · <strong style={{ color: C.text }}>{a.action}</strong>
          {a.reason ? ` — ${a.reason}` : ''}
        </div>
      ))}
    </div>
  )
}
