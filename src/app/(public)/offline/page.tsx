import Link from 'next/link'

export const metadata = { title: 'Offline — Susu' }

export default function OfflinePage() {
  return (
    <main style={{ minHeight: '100vh', background: '#07090f', color: '#e8ecff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, textAlign: 'center' }}>
      <div>
        <div style={{ fontSize: 44, marginBottom: 14 }} aria-hidden="true">📡</div>
        <h1 style={{ fontSize: 24, fontWeight: 900, marginBottom: 10 }}>You are offline</h1>
        <p style={{ color: '#a7b6d3', fontSize: 14, lineHeight: 1.65, maxWidth: 380, marginBottom: 20 }}>
          Susu needs a connection to load your groups and confirm payments. Nothing you do offline is saved — reconnect and try again. Do not repeat a payment until you can check whether it went through.
        </p>
        <Link href="/home" style={{ color: '#00c9a7', fontWeight: 800 }}>Try again</Link>
      </div>
    </main>
  )
}
