import { LegalPage, H } from '../legal'
import { RULES_SECTIONS, CURRENT_RULES_VERSION } from '@/lib/failsafe'

export const metadata = { title: 'Susu Rules — eSusu' }

const SUMMARY: [string, string][] = [
  ['You pay', 'The same amount every round (plus Paystack’s 1.95% fee on top, shown before you pay). You do not pay in the round you collect.'],
  ['You collect', 'Once, in your turn: the contribution × the number of other members, minus the 2% platform fee (0% if you are Premium). No verified ID, no payout.'],
  ['Fees', '2% of each payout · 1.95% Paystack fee added when you pay in · Premium GH₵49/month or GH₵399/year · early withdrawal at least 1%. Nothing else is taken quietly.'],
  ['If you miss', 'Late fees may apply, your security money (collateral) and the person who backs you can be charged, and money you still owe after collecting stays as a recorded debt. Joining means paying for the whole cycle.'],
]

export default function RulesPage() {
  return (
    <LegalPage title={`Susu Rules (version ${CURRENT_RULES_VERSION})`}>
      <section aria-label="Rules summary" style={{ background: '#0b1220', border: '1.5px solid #00c9a755', borderRadius: 14, padding: '18px 20px', marginBottom: 20 }}>
        <div style={{ fontSize: 17, fontWeight: 900, color: '#e8ecff', marginBottom: 12 }}>The short version</div>
        <dl style={{ margin: 0, display: 'grid', gap: 12 }}>
          {SUMMARY.map(([k, v]) => (
            <div key={k}>
              <dt style={{ fontSize: 14, fontWeight: 900, color: '#00c9a7', textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 2 }}>{k}</dt>
              <dd style={{ margin: 0, fontSize: 15, lineHeight: 1.65 }}>{v}</dd>
            </div>
          ))}
        </dl>
        <p style={{ fontSize: 14, lineHeight: 1.65, margin: '14px 0 0' }}>Your group&apos;s exact amounts are shown to you before you join. The full rules below are what you accept — the summary does not replace them.</p>
      </section>
      <p>Plain language, no fine print tricks. These are the rules every member accepts before joining a group. Your group may set its own amounts (contribution, security money/collateral, late fee) — those exact numbers are shown to you before you join, and your acceptance is recorded.</p>
      {RULES_SECTIONS.map(s => (
        <section key={s.title}>
          <H>{s.title}</H>
          {s.body.map((b, i) => <p key={i} style={{ marginBottom: 10 }}>{b}</p>)}
        </section>
      ))}
    </LegalPage>
  )
}
