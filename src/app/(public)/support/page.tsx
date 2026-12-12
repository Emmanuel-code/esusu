import { LegalPage, H } from '../legal'
import SupportForm from './SupportForm'
import { validSupportEmail } from '@/lib/failsafe'

export const metadata = { title: 'Support — eSusu' }

export default function SupportPage() {
  const supportEmail = validSupportEmail(process.env.NEXT_PUBLIC_SUPPORT_EMAIL)
  return (
    <LegalPage title="Support">
      <p>Send a case below — every case is recorded and given a case number, whether or not a support email is configured. Support replies to the phone number or email you give, aiming within 2 working days (death, incapacity and dispute cases first). Include your group name, the phone number on your account, and any payment reference.</p>
      <SupportForm />
      {supportEmail && (
        <p style={{ marginTop: 16 }}>You can also email <a href={`mailto:${supportEmail}`} style={{ color: '#00c9a7', fontWeight: 700 }}>{supportEmail}</a>.</p>
      )}
      <H>Death, incapacity or a serious dispute</H>
      <p>Use the form above with that case type and <strong>pick the group</strong> from the list. If you are signed in as a member of that group, picking it freezes the group straight away while support reviews: no payout, security-money seizure or guarantor charge runs against a deceased or incapacitated member in the meantime. If you are family and cannot sign in, send the case anyway with the group name and the member&apos;s name, your relationship, and how to reach the family — support will freeze it after checking. Security money and any pot due are handled with the named beneficiary or family after identity checks — never automatically to whoever asks first.</p>
      <H>Payment taken but not showing?</H>
      <p>Do not pay again. Keep the payment reference shown in the app (Home and Profile keep your receipts) and check your group again after a few minutes — confirmed Paystack payments are applied automatically. If it still does not show, send a support case above with the reference.</p>
      <H>Group problems</H>
      <p>For missed contributions, position questions or removing a member, your group admin is the first contact — they control invites and exits in the app. If the admin is the problem, use the dispute case type above.</p>
      <H>Account, data and deletion</H>
      <p>Self-service data export and account deletion are not available in the app yet. Send a support case above (type: My data / deletion) to request either — you will get a case number for the request. Group financial records may need to be retained for other members.</p>
      <H>Forgot your password?</H>
      <p>Use “Forgot password?” on the sign-in screen to get a reset link by email. Phone sign-in uses an SMS code instead.</p>
    </LegalPage>
  )
}
