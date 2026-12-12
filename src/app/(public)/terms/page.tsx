import { LegalPage, H } from '../legal'

export const metadata = { title: 'Terms — Susu' }

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Use">
      <p>By creating a Susu account you agree to these terms. eSusu is operated by Emmanuel Jimah Bakeri (Septnova) in Ghana. eSusu is not a bank and is not licensed as one.</p>
      <H>Where the money sits (custody, plainly)</H>
      <p>Contributions, upfront payments and collateral are paid through Paystack into eSusu&apos;s pooled Paystack balance and held there until they are paid out as a pot, refunded as collateral, or applied to a debt. That is custody of your money by the operator, pooled with other groups&apos; money — it is not a bank deposit, it earns no interest, and it is not covered by any deposit-protection scheme. Payouts are sent only from verified cash actually received, and only after Paystack confirms the transfer. Until Ghanaian regulatory advice is completed, eSusu runs as a small pilot with known groups and daily reconciliation; do not put in money you cannot afford to have delayed.</p>
      <H>How a group works</H>
      <p>Members contribute a fixed amount each round. In each round one member collects the pot — the contribution multiplied by the number of other members — and the collector does not contribute that round. Joining a group is a financial commitment to keep contributing for the whole cycle, including after you have collected.</p>
      <H>Collateral, late fees and exiting</H>
      <p>Some groups require collateral (security money) before the cycle starts and apply late fees. Even if an admin sets collateral to GH₵0, new/unproven members still post at least one contribution as collateral (half a contribution in a trusted/family circle); this platform floor is shown before joining. The Paystack payment fee paid on top of collateral goes to Paystack and is not returned when collateral is refunded. A late fee is not waived by paying the contribution afterwards — it stays payable until paid, and partial payments reduce the amount outstanding. If you leave after collecting, the contributions you still owe are recorded as a debt, with your collateral applied against it. Refunds due on exit or at cycle end are recorded as refund-pending, checked (identity, payout name-match, and any debt the money must first cover), then sent by transfer; they are not instant, and the app shows the reason while a refund is held (for example no saved payment method, a name mismatch, or a platform-balance top-up being needed). A pending refund has not been paid until Paystack confirms the transfer.</p>
      <H>Fees and Premium</H>
      <p>A 2% platform fee is deducted from non-premium payouts (the exact percentage for your group is shown before you join and is the percentage actually charged; example: a GH₵500 pot minus 2% pays GH₵490). Premium costs GH₵49 per month or GH₵399 per year (all-in), charged in Ghana cedis via Paystack for the period you choose, and gives early withdrawal from verified paid-in contributions, 0% payout fee and access to the AI advisor. Premium does not auto-renew: it ends when the period you paid for ends and nothing is charged again unless you buy it again. Premium payments are not refundable once the period has started, except where payment was taken in error or Premium was never activated. If Premium lapses before a round completes, the platform fee then applies only to cash still to be paid out — money already withdrawn early while Premium is never charged the platform fee afterwards.</p>
      <p>When you pay a contribution, collateral, upfront amount, late fee or debt repayment, Paystack&apos;s 1.95% payment fee is added on top, grossed up because Paystack takes 1.95% of the total charged (example: a GH₵100 contribution costs GH₵101.99 in total, so the full GH₵100 counts). The exact total is shown before you pay; the fee goes to Paystack and never reduces the pot. Paying in instalments grosses up and rounds up each instalment separately to the pesewa, so splitting can cost a few pesewas more in fees. Every payout, early withdrawal and refund transfer also costs GH₵1 in Paystack transfer fees: the platform absorbs that GH₵1 from its platform fee and other fees, you receive the stated net amount in full, and the GH₵1 is never deducted from you. Early withdrawal carries a fee of at least 1% (your group admin may set it higher, never lower), shown before you confirm. Late fees split half to the group pot and half to the platform.</p>
      <H>Payments</H>
      <p>Payments and transfers are processed by Paystack in GHS. A payment is only complete when Paystack confirms it. If money leaves your account without confirmation in the app, keep the payment reference and contact support (see the Support page) rather than paying again.</p>
      <H>Your responsibilities</H>
      <p>Use your own phone number and payment methods, keep your login details to yourself, and only invite people who understand the commitment. Group admins are responsible for who they admit. Trust scores reflect payment records in the app and are not a credit rating.</p>
      <H>Availability</H>
      <p>The service is provided as-is while it is being built out. Features may change, and some things described as coming later (for example self-service account deletion) are not available yet.</p>
      <H>Eligibility</H>
      <p>You must be 18 or older and use a Ghana Mobile Money number or Ghana bank account for transactions. Susu is starting in Ghana.</p>
    </LegalPage>
  )
}
