import Link from 'next/link'
import type { ReactNode } from 'react'

const C = { bg: '#07090f', card: '#111827', border: '#1e2a3a', teal: '#00c9a7', text: '#e8ecff', sub: '#a7b6d3' }

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main style={{ minHeight: '100vh', background: C.bg, color: C.text, padding: '32px 20px 64px' }}>
      <div style={{ maxWidth: 720, margin: '0 auto' }}>
        <Link href="/auth" style={{ color: C.teal, fontWeight: 700, fontSize: 13 }}>← Susu</Link>
        <h1 style={{ fontSize: 30, fontWeight: 900, margin: '18px 0 6px', fontFamily: "'Playfair Display',Georgia,serif" }}>{title}</h1>
        <p style={{ fontSize: 12.5, color: C.sub, marginBottom: 24 }}>Last updated: December 2026. This page describes how Susu actually works today; if something here does not match the app, the app behaviour is what applies and this page should be corrected.</p>
        <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 16, padding: '24px 26px', fontSize: 14.5, lineHeight: 1.75, color: C.sub }}>
          {children}
        </div>
        <nav aria-label="Legal" style={{ display: 'flex', gap: 16, marginTop: 20, fontSize: 13 }}>
          <Link href="/rules" style={{ color: C.teal }}>Susu Rules</Link>
          <Link href="/privacy" style={{ color: C.teal }}>Privacy</Link>
          <Link href="/terms" style={{ color: C.teal }}>Terms</Link>
          <Link href="/support" style={{ color: C.teal }}>Support</Link>
        </nav>
      </div>
    </main>
  )
}

export function H({ children }: { children: ReactNode }) {
  return <h2 style={{ fontSize: 17, fontWeight: 900, color: '#e8ecff', margin: '22px 0 8px' }}>{children}</h2>
}
