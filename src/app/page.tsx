import Link from 'next/link'

export const metadata = {
  title: 'eSusu — Rotating savings groups in Ghana',
  description: 'eSusu helps trusted groups in Ghana run susu together: everyone pays in each round, one member collects the pot. Operated by Emmanuel Jimah Bakeri (Septnova). eSusu is not a bank.',
}

const C = { bg: '#07090f', card: '#111827', border: '#1e2a3a', teal: '#00c9a7', gold: '#f5a623', text: '#e8ecff', sub: '#a7b6d3', muted: '#94a8cc' }
const FD = "'Playfair Display',Georgia,serif"
const card: React.CSSProperties = { background: C.card, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px 22px', marginBottom: 14 }
const h2: React.CSSProperties = { fontSize: 20, fontWeight: 900, color: C.text, fontFamily: FD, margin: '0 0 10px' }
const body: React.CSSProperties = { fontSize: 15, color: C.sub, lineHeight: 1.75, margin: 0 }
const navLink: React.CSSProperties = { color: C.teal, fontWeight: 700, fontSize: 14.5, padding: '13px 12px', minHeight: 48, display: 'inline-flex', alignItems: 'center' }

export default function LandingPage() {
  return (
    <main style={{ minHeight: '100vh', background: C.bg, color: C.text, padding: '28px 18px 64px' }}>
      <div style={{ maxWidth: 760, margin: '0 auto' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 36 }}>
          <span style={{ fontSize: 24, fontWeight: 900, fontFamily: FD }}>eSusu</span>
          <nav aria-label="Main" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <Link href="/rules" style={navLink}>Rules</Link>
            <Link href="/terms" style={navLink}>Terms</Link>
            <Link href="/support" style={navLink}>Support</Link>
            <Link href="/auth" style={{ background: C.teal, color: '#04241d', fontWeight: 900, fontSize: 15, padding: '13px 20px', minHeight: 48, borderRadius: 11, display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Sign in</Link>
          </nav>
        </header>

        <h1 style={{ fontSize: 36, lineHeight: 1.2, fontWeight: 900, fontFamily: FD, margin: '0 0 14px' }}>Susu with your people, without the notebook.</h1>
        <p style={{ ...body, fontSize: 17, marginBottom: 22 }}>
          eSusu helps a trusted group in Ghana run rotating savings together. Everyone pays the same amount
          each round, and in each round one member collects the whole pot. The app keeps the order, the
          payment record and the reminders — so nobody has to argue from memory about who paid.
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 34 }}>
          <Link href="/auth" style={{ background: C.teal, color: '#04241d', fontWeight: 900, fontSize: 16, padding: '14px 26px', minHeight: 52, borderRadius: 12, display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Start with your phone number</Link>
          <Link href="/rules" style={{ border: `1.5px solid ${C.border}`, color: C.text, fontWeight: 800, fontSize: 15, padding: '14px 22px', minHeight: 52, borderRadius: 12, display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Read the rules first</Link>
        </div>

        <section style={card} aria-labelledby="how">
          <h2 id="how" style={h2}>How it works</h2>
          <ol style={{ ...body, paddingLeft: 22, display: 'grid', gap: 8 }}>
            <li>One person creates a group and invites people they trust. The amount, the order and every fee are shown before anyone joins.</li>
            <li>Each round, every member except that round&apos;s collector pays in by Mobile Money or bank through Paystack.</li>
            <li>The collector receives the pot — the contribution multiplied by the number of other members.</li>
            <li>Joining is a commitment for the whole cycle, including after you have collected. Groups can require security money (collateral) and a person who backs you (a guarantor) before the first round.</li>
          </ol>
        </section>

        <section style={card} aria-labelledby="fees">
          <h2 id="fees" style={h2}>Fees, plainly</h2>
          <ul style={{ ...body, paddingLeft: 22, display: 'grid', gap: 8 }}>
            <li><strong style={{ color: C.text }}>2% platform fee</strong> is deducted from a payout, unless the collector is Premium.</li>
            <li><strong style={{ color: C.text }}>1.95% Paystack fee</strong> is added on top when you pay a contribution, security money, upfront amount, late fee or debt. It goes to Paystack, is shown before you pay, and never reduces the pot.</li>
            <li><strong style={{ color: C.text }}>Premium is GH₵49/month or GH₵399/year</strong> (all-in): 0% payout fee, early withdrawal from money already paid in, and the AI advisor. Early withdrawal itself carries a fee of at least 1%, shown before you confirm.</li>
            <li>Late fees, where a group sets them, split half to the group pot and half to the platform.</li>
          </ul>
        </section>

        <section style={{ ...card, borderColor: `${C.gold}55` }} aria-labelledby="custody">
          <h2 id="custody" style={h2}>Where the money sits — read this</h2>
          <p style={body}>
            eSusu is operated by <strong style={{ color: C.text }}>Emmanuel Jimah Bakeri (Septnova)</strong> in Ghana.
            eSusu is <strong style={{ color: C.text }}>not a bank</strong> and is not licensed as one. Contributions,
            upfront payments and security money are paid through Paystack into eSusu&apos;s pooled Paystack balance
            and held there until they are paid out as a pot, refunded, or applied to a debt. That is custody of
            your money by the operator, pooled with other groups&apos; money — it is not a bank deposit, it earns
            no interest, and no deposit-protection scheme covers it. Payouts are sent only from verified cash
            actually received. eSusu is running as a small pilot with known groups, so do not put in money you
            cannot afford to have delayed.
          </p>
        </section>

        <section style={card} aria-labelledby="safety">
          <h2 id="safety" style={h2}>Before you join a group</h2>
          <p style={body}>
            Only join groups with people you know and trust — eSusu records payments, it cannot make a person
            honest. You must be 18 or older, use your own Ghana Mobile Money number or bank account, and verify
            your ID before you can collect a payout. If a member dies, becomes incapacitated, or a serious
            dispute starts, any member can raise a case on the{' '}
            <Link href="/support" style={{ color: C.teal, fontWeight: 700 }}>support page</Link> and the group is
            frozen while it is reviewed.
          </p>
        </section>

        <footer style={{ marginTop: 28, fontSize: 14, color: C.muted, lineHeight: 1.8 }}>
          <nav aria-label="Legal" style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
            <Link href="/rules" style={navLink}>Susu Rules</Link>
            <Link href="/terms" style={navLink}>Terms</Link>
            <Link href="/privacy" style={navLink}>Privacy</Link>
            <Link href="/support" style={navLink}>Support</Link>
            <Link href="/auth" style={navLink}>Sign in</Link>
          </nav>
          <p style={{ margin: 0 }}>eSusu · Operated by Emmanuel Jimah Bakeri (Septnova), Ghana · Not a bank · Payments by Paystack in Ghana cedis.</p>
        </footer>
      </div>
    </main>
  )
}
