import { LegalPage, H } from '../legal'
import { RULES_SECTIONS, CURRENT_RULES_VERSION } from '@/lib/failsafe'

export const metadata = { title: 'Susu Rules — eSusu' }

export default function RulesPage() {
  return (
    <LegalPage title={`Susu Rules (version ${CURRENT_RULES_VERSION})`}>
      <p>Plain language, no fine print tricks. These are the rules every member accepts before joining a group. Your group may set its own amounts (contribution, collateral, late fee) — those exact numbers are shown to you before you join, and your acceptance is recorded.</p>
      {RULES_SECTIONS.map(s => (
        <section key={s.title}>
          <H>{s.title}</H>
          {s.body.map((b, i) => <p key={i} style={{ marginBottom: 10 }}>{b}</p>)}
        </section>
      ))}
    </LegalPage>
  )
}
