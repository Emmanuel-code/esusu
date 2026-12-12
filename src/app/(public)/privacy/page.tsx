import Link from 'next/link'
import { LegalPage, H } from '../legal'
import { validSupportEmail } from '@/lib/failsafe'

export const metadata = { title: 'Privacy — eSusu' }

export default function PrivacyPage() {
  const supportEmail = validSupportEmail(process.env.NEXT_PUBLIC_SUPPORT_EMAIL)
  return (
    <LegalPage title="Privacy Policy">
      <p>eSusu helps groups in Ghana run rotating savings (susu) together. It is operated by Emmanuel Jimah Bakeri (Septnova) in Ghana, who is responsible for the data described here. This policy explains what the app collects, who processes it, and how to ask for your data or deletion.</p>
      <H>What we collect</H>
      <p>Account details (name, email and/or Ghana phone number), group membership and contribution/payout records, payment method details you save (provider and number/account), notifications, support cases you send, and — only if you submit it for verification — a photo of a government-issued ID and the ID number you type.</p>
      <H>Who processes it</H>
      <p><strong>Supabase</strong> hosts the database, authentication and file storage (including ID uploads in private storage). <strong>Paystack</strong> processes payments and transfers in Ghana cedis; your Mobile Money or bank approval happens with Paystack and your provider. <strong>Arkesel</strong> sends SMS codes and notifications. <strong>Anthropic</strong> (Claude) processes the group summary sent to the Premium AI advisor when you use that feature — your name, trust/payment summary and group names, amounts and at-risk members are included in that summary, so do not use the advisor if you do not want that sent. <strong>Google</strong> processes your sign-in if you choose “Continue with Google”. <strong>Vercel</strong> hosts the app itself, so requests to eSusu pass through Vercel&apos;s servers. These providers process data under their own terms; some may store data outside Ghana.</p>
      <H>ID verification and your ID number</H>
      <p>ID documents are reviewed manually by the operator (Emmanuel Jimah Bakeri, Septnova) — not by an automated service, and not shown to group members. The ID number you type is not stored as plain text: it is stored as a one-way hash (a fingerprint) used only to stop the same ID being verified on two accounts. The photo itself is kept in private storage so the review can be checked. Only upload an ID you are comfortable sharing for this purpose.</p>
      <H>What other members and admins see</H>
      <p>Group members can see your name, profile photo if you add one, position in the group, whether you have paid, and your trust score once you have a payment record. Your group&apos;s admin can also see members&apos; phone numbers (to run the group and chase payments), and the platform operator can see account, group, payment and support-case records as needed to run eSusu, review IDs and resolve disputes. Your ID photo and ID number are never shown to group members or group admins.</p>
      <H>Security, honestly</H>
      <p>Data is transmitted over HTTPS and stored with our providers above. eSusu is <strong>not end-to-end encrypted</strong>: the operator and the service providers above can access data as needed to run the service and review IDs. Do not put information in group names or notes that you would not want stored on a server.</p>
      <H>How long we keep it</H>
      <p>Account, group and payment records are kept while your account is open and for as long afterwards as other members&apos; records, dispute handling and financial reconciliation need them — a group&apos;s contribution and payout history cannot be erased for one member without destroying the others&apos; proof of payment. Support cases are kept so decisions (for example, a frozen group or a family claim) can be checked later. ID photos are kept while the verification stands; ask through the support form if you want yours deleted after verification and we will tell you honestly whether the duplicate-ID check still needs the hash. Nothing is sold, and your data is not used for advertising.</p>
      <H>Your choices: copy, correction, deletion</H>
      <p>Self-service data export and account deletion are not built into the app yet — there is no button that pretends to do it. To request a copy of your data, a correction, or deletion of your account, use the <Link href="/support" style={{ color: '#00c9a7', fontWeight: 700 }}>support form</Link> (type: My data / deletion); you will get a case number and a reply to the contact you give.{supportEmail ? <> You can also email <a href={`mailto:${supportEmail}`} style={{ color: '#00c9a7' }}>{supportEmail}</a>.</> : null} We may need to verify it is really you (for example, from your account phone number) before handing over or deleting anything, and group financial records may need to be retained for other members even after your account is closed.</p>
      <H>Children</H>
      <p>eSusu involves financial commitments and is intended for adults. Do not create an account if you are under 18.</p>
    </LegalPage>
  )
}
