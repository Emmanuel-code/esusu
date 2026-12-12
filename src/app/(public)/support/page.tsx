import { LegalPage, H } from '../legal'

export const metadata = { title: 'Support — Susu' }

export default function SupportPage() {
  const supportEmail = process.env.NEXT_PUBLIC_SUPPORT_EMAIL
  return (
    <LegalPage title="Support">
      {supportEmail ? (
        <p>Email us at <a href={`mailto:${supportEmail}`} style={{ color: '#00c9a7', fontWeight: 700 }}>{supportEmail}</a>. Include your group name, the phone number on your account, and any payment reference — that is what we need to trace a payment.</p>
      ) : (
        <p>A support channel is not configured yet, so there is no support email or chat to contact right now. We would rather say that plainly than publish an address nobody reads.</p>
      )}
      <H>Payment taken but not showing?</H>
      <p>Do not pay again. Keep the payment reference shown in the app and check your group again after a few minutes — confirmed Paystack payments are applied automatically. If it still does not show, {supportEmail ? 'email support with the reference.' : 'give the reference to your group admin so it can be traced once support opens.'}</p>
      <H>Group problems</H>
      <p>For missed contributions, position questions or removing a member, your group admin is the first contact — they control invites and exits in the app.</p>
      <H>Account, data and deletion</H>
      <p>Self-service data export and account deletion are not available in the app yet. {supportEmail ? 'Email support to request either.' : 'Once a support channel is configured, these requests will be handled through it.'} Group financial records may need to be retained for other members.</p>
      <H>Forgot your password?</H>
      <p>Use “Forgot password?” on the sign-in screen to get a reset link by email. Phone sign-in uses an SMS code instead.</p>
    </LegalPage>
  )
}
