'use client'
import { ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useUser, useStore } from '@/store'
import { Spin, Avatar } from '@/components/ui'

const C = { bg: '#07090f', sf: '#0c0f1c', card: '#111827', border: '#1e2a3a', teal: '#00c9a7', text: '#e8ecff', sub: '#7a8aaa', muted: '#94a8cc' }

const ITEMS = [
  { p: '/admin', l: 'Overview', i: '📊' },
  { p: '/admin/verify', l: 'Verification queue', i: '🛡️' },
]

export default function AdminLayout({ children }: { children: ReactNode }) {
  const user = useUser()
  const { isBooting } = useStore()
  const path = usePathname()

  if (isBooting || !user) return <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Spin size={40} /></div>
  if (!user.isAdmin) return <div style={{ padding: 40, textAlign: 'center', color: '#ff4d6d' }}>Access Denied</div>

  return (
    <div className="admin-layout" style={{ display: 'flex', minHeight: '100vh', background: C.bg, color: C.text, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
      {/* Sidebar */}
      <div className="admin-sidebar" style={{ width: 280, borderRight: `1px solid ${C.border}`, background: C.sf, display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '30px 24px', borderBottom: `1px solid ${C.border}` }}>
          <Link href="/home" aria-label="Back to Susu home" style={{ textDecoration: 'none' }}>
            <h1 style={{ fontSize: 24, fontWeight: 900, color: C.text, margin: 0, fontFamily: "'Playfair Display', Georgia, serif", letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: 8 }}>
              SUSU <span style={{ padding: '2px 6px', background: `${C.teal}20`, color: C.teal, fontSize: 10, borderRadius: 6, textTransform: 'uppercase', letterSpacing: '0.1em', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Admin</span>
            </h1>
          </Link>
        </div>

        <div style={{ flex: 1, padding: '24px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {ITEMS.map(i => {
            const active = path === i.p || (i.p !== '/admin' && path.startsWith(i.p))
            return (
              <Link key={i.p} href={i.p} style={{ textDecoration: 'none' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderRadius: 12, background: active ? `${C.teal}15` : 'transparent', color: active ? C.teal : C.sub, fontWeight: active ? 800 : 600, fontSize: 14, transition: 'all 0.2s', border: `1px solid ${active ? `${C.teal}30` : 'transparent'}` }}>
                  <span style={{ fontSize: 18 }}>{i.i}</span>
                  {i.l}
                </div>
              </Link>
            )
          })}
        </div>

        <div style={{ padding: 24, borderTop: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', gap: 12 }}>
          <Avatar initials={user.name?.[0] || 'A'} src={user.avatarUrl ?? undefined} size={40} />
          <div style={{ overflow: 'hidden' }}>
            <div style={{ fontSize: 14, fontWeight: 800, color: C.text, whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{user.name || 'Admin'}</div>
            <div style={{ fontSize: 11, color: C.sub }}>Admin</div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div style={{ flex: 1, overflowY: 'auto' }}>
        <div style={{ maxWidth: 1000, margin: '0 auto', padding: '40px 30px' }}>
          {children}
        </div>
      </div>
    </div>
  )
}
