import { LegalPage, H } from '../legal'

export const metadata = { title: 'Privacy — Susu' }

export default function PrivacyPage() {
  const supportEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? '') && !(process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? '').includes('example.') ? process.env.NEXT_PUBLIC_SUPPORT_EMAIL : undefined
  return (
    <LegalPage title="Privacy Policy">
      <p>Susu helps groups in Ghana run rotating savings (susu) together. This policy explains what data the app collects and who processes it.</p>
      <H>What we collect</H>
      <p>Account details (name, email and/or Ghana phone number), group membership and contribution/payout records, payment method details you save (provider and number/account), notifications, and — only if you choose to submit it — a photo of a government-issued ID for verification.</p>
      <H>Who processes it</H>
      <p><strong>Supabase</strong> hosts the database, authentication and file storage (including ID uploads in private storage). <strong>Paystack</strong> processes payments and transfers in Ghana cedis; your Mobile Money or bank approval happens with Paystack and your provider. <strong>Africa&apos;s Talking</strong> sends SMS verification codes and notifications. An AI provider processes the group summary sent to the AI advisor when you use that feature.</p>
      <H>ID verification</H>
      <p>ID documents are reviewed manually by Susu administrators. They are not shown to group members. Only upload an ID you are comfortable sharing for this purpose.</p>
      <H>What other members see</H>
      <p>Group members can see your name, profile photo if you add one, position in the group, whether you have paid, and your trust score once you have a payment record.</p>
      <H>Security, honestly</H>
      <p>Data is transmitted over HTTPS and stored with our providers above. Susu is <strong>not end-to-end encrypted</strong>: administrators and the service providers above can access data as needed to run the service and review IDs. Do not put information in group names or notes that you would not want stored on a server.</p>
      <H>Your choices</H>
      <p>Self-service data export and account deletion are not built into the app yet. {supportEmail ? <>To request a copy of your data or deletion, email <a href={`mailto:${supportEmail}`} style={{ color: '#00c9a7' }}>{supportEmail}</a>.</> : 'A support contact is not configured yet; once it is, data and deletion requests will be handled through it (see the Support page).'} Records of group contributions, payouts and debts may need to be retained for other members&apos; records.</p>
      <H>Children</H>
      <p>Susu involves financial commitments and is intended for adults. Do not create an account if you are under 18.</p>
    </LegalPage>
  )
}
