# eSusu — How It Works, Operator Guide

Plain language. Written 12 December 2026 after the final audit.
Operator: **Emmanuel Jimah Bakeri (Septnova), Ghana.** eSusu is **not a bank**.
Members' money is held in eSusu's pooled Paystack balance until payout or refund.
There is no deposit protection. Say this plainly, every time. It is the trust.

---

## 1. What eSusu is

Digital susu (rotating savings). A group agrees an amount and a rhythm
(daily/weekly/biweekly/monthly). Every round, everyone except the collector
pays in. One member collects the pot. Next round, the next member collects,
until everyone has collected once. Then the cycle ends or restarts.

Example used everywhere below: **10 members, GH₵100 a week.**
Pot = 100 × 9 = **GH₵900** (the collector does not pay their own round).

## 2. The member journey, step by step

1. **See the landing page.** What susu is, who runs it, that it is not a bank,
   where money sits, every fee. No fake numbers, no testimonials.
2. **Sign in with phone + SMS code** (default), email, or Google.
3. **Verify ID** (Ghana Card / driver's licence photo + ID number).
   Reviewed manually by Emmanuel. The number is stored only as a hash to stop
   duplicate accounts. Members never see the document. **No verified ID, no
   payout — any group, even family.** This rule cannot be switched off by a
   group admin.
4. **Join a group by invite link.** Before joining they see the exact rules:
   contribution, security money (collateral), late fee, fees, net pot example,
   what happens if they miss. They tick acceptance; it is recorded with the
   rules version. No acceptance, no join.
5. **Pay security money + first contribution upfront** (default rule).
   New/unproven members always post at least one contribution as security
   money, half in a trusted circle — even if the admin set collateral to zero.
   Their spot is "pending payment" until paid.
6. **Rounds run.** Each round: pay by MoMo through Paystack. Checkout shows
   amount + payment fee + total before paying (GH₵100 → GH₵101.99 total;
   the extra GH₵1.99 is Paystack's 1.95%, grossed up so the pot is never
   shorted). Receipt with reference appears in the app. Group sees who paid,
   verified cash in eSusu separate from "marked paid outside" (cash handed
   to admin directly — that money can never fund a payout).
7. **Collect.** On your round, the pot is sent **instantly to your MoMo**
   once the round completes and Paystack confirms the transfer. Your MoMo
   number must match your verified phone and the account name must match
   your ID name. Non-Premium: GH₵900 pot − 2% fee (GH₵18) = **GH₵882 received**.
   Premium: **GH₵900 received**.
8. **Early withdrawal (Premium only, if group allows):** draw from what
   others have already paid in, minus at least 1% fee, shown before confirming.
   Drawing early counts as collecting — you still owe every remaining round.
9. **Cycle ends.** Security money remainder is sent back to verified MoMo
   after checks, unless held for open debt / missing payment method /
   unverified ID — the app shows the reason. The payment fee paid on security
   money is not returned (disclosed upfront).

**Rotation order:** proven members collect first, new members last, members
with debt/default very last. The group creator gets no favour. This is shown
before joining.

## 3. When things go wrong (scenarios)

**Member pays late.** Grace period (default 5 days), then late fee
(default GH₵10) is added once. Paying the contribution does **not** erase
the late fee. When the late fee is paid: half goes to the group pot,
half to the platform.

**Member collects, then stops paying (the big fear).** This is a default.
In order: (1) their security money is seized, only what is owed, remainder
stays refundable; (2) their guarantor — "the person who backs you", a proven
verified member who accepted a capped amount in the app before the member
could collect early in the rotation — is charged up to that cap;
(3) the rest becomes recorded debt. Debt blocks joining/creating groups and
collecting anywhere until repaid. **Honest limit: nobody can force money out
of a person's MoMo.** Security money + guarantor + debt + exclusion is the
ceiling. That is why new members collect last and post security money.

**Member exits.** Before collecting: security money remainder refunded after
checks; contributions already paid into rounds are not refunded (they funded
other members' pots). After collecting or early withdrawal: debt = every
round still owed + unpaid current round + late fees, security money seized
against it first.

**Payout transfer fails.** The round does not advance and the collector is
not marked collected until Paystack confirms. Failure reopens the round;
nobody is told "sent" when it wasn't. A reversal after success creates debt
for the net amount received and freezes the group for review.

**Death / incapacity / serious dispute.** Family or member files a support
case naming the group; the group freezes — no payout, seizure, or guarantor
charge — until Emmanuel reviews. Support replies with a case number,
aim within 2 working days.

**Admin marks cash paid outside eSusu.** Recorded honestly as manual, never
counts as cash for payout, admin cannot mark their own contribution.

## 4. Monetization — your cut, with numbers

| Fee | Who pays | Amount |
|---|---|---|
| Paystack collection fee | Member, shown at checkout | 1.95% grossed up (GH₵100 → GH₵101.99) |
| Platform payout fee | Collector | 2% of pot, **0% Premium** |
| Early withdrawal fee | Premium member drawing early | ≥1% (admin may set higher) |
| Late fee | Late member | default GH₵10, split 50% pot / 50% platform |
| Premium | Member | GH₵49/month or GH₵399/year, no auto-renewal |
| Transfer cost | **Platform** | GH₵1 per MoMo payout, from your fees |

Per GH₵900 pot: your 2% = GH₵18, minus GH₵1 transfer = **GH₵17 kept**.
Member's total cost to collect GH₵882 is about GH₵36 across the cycle —
compare a traditional susu collector who often keeps a full contribution
(GH₵100 on this pot). You are cheaper, with records and protection.

Scale (weekly GH₵900 pots, non-Premium):
- 10 groups → ~GH₵170/week
- 100 groups → ~GH₵1,700/week (~GH₵7,400/month)
- 500 groups → ~GH₵8,500/week (~GH₵37,000/month)

Premium is the better money: 200 Premium members × GH₵49 = **GH₵9,800/month**
recurring, before any pot fees. Path to GH₵10,000/month ≈ 200 Premium
members, or ~140 weekly GH₵900 pots, or a mix. Costs: GH₵1/payout,
SMS ~GH₵0.029 each (Arkesel), hosting/Supabase tiers as you grow,
your time on ID review and support.

**Never:** interest on pooled float, ads, selling member data, touching
custody money. The pooled balance is members' money, full stop.

## 5. Trust playbook for Ghana

Ghana has trust issues with online payment apps — earned, by scams.
eSusu wins by being visibly honest where money moves:

- **Start with known groups.** Family, church, market women, workplace —
  through a trusted admin people already know. Strangers later.
- **Small pots first.** GH₵20–50 rounds prove payouts before GH₵500 asks.
- **Payout proof, with consent.** Screenshot/receipt of a real instant MoMo
  payout shared to the group (amount + reference, number hidden).
- **Name-match always.** Payout only to MoMo matching verified phone + ID
  name. Tell members this protects them if their account is stolen.
- **Receipt for everything.** Every payment shows reference, fee, total.
  Teach members: "check your receipt in the app before you pay again."
- **Show the registration.** Once Septnova is registered, display the
  certificate/photo in the app footer and at physical meetings. Be present
  in person for first groups — Navrongo/Bolga first.
- **Answer "is this a scam? where is my money?" honestly:**
  "I am Emmanuel Jimah Bakeri, Septnova, here in Ghana. eSusu is not a bank.
  Your money sits in our pooled Paystack balance — Paystack is licensed by
  the Bank of Ghana — until your payout day, then it goes instantly to your
  MoMo. You see every payment and the pot in the app. Start with a small
  group of people you know. If I ever cannot pay, the app shows why."
- **Red flags — never do these:** promise guaranteed returns or interest;
  ask members to pay to a personal MoMo number outside the app; hide fees;
  fake testimonials or member counts; pressure to join big first;
  use pooled money for anything; claim Bank of Ghana licensing you don't have.

Member trust journey: sees operator name + not-a-bank → joins a known
admin's small group → pays GH₵101.99, gets receipt → watches pot fill with
names → collects GH₵882 instantly with reference → tells the next group.
That loop, repeated, is the marketing.

## 6. Security — honest answer for users

"Your money is protected by locks, not promises. Amounts are set by our
server, never by your phone. Paystack confirms every payment to us with a
secret signature — a fake confirmation is rejected. Payouts go only to the
MoMo number matching your verified phone and ID name. Your ID photo sits in
private storage only the operator can open for review. Login codes expire in
10 minutes and lock after wrong tries. No app on earth is unhackable — if
your SIM is swapped or your phone is stolen, contact support immediately so
we freeze payouts. We will never ask for your MoMo PIN or SMS code."

What the final audit verified: webhook signature + amount checks, server-set
amounts, payout name/phone match, IDOR checks on every route, private ID
bucket, rate limits, session revocation on phone change. One serious hole
was found and fixed in code (database guard triggers that never fired,
migration 011) — it must be applied live and re-tested before real money.

**Your own security duties, Emmanuel:**
- 2FA on Supabase, Paystack, GitHub, Vercel, Arkesel, email. Today.
- Service-role key and Paystack secret key: Vercel env only, never chat,
  never screenshots, never GitHub. Rotate immediately if ever exposed.
- Your admin account: strong unique password + 2FA; it can see ID documents.
- Never share OTP codes. Nobody from eSusu/Paystack will ask.
- Monthly: review admin list, unexpected premium/verified accounts,
  Paystack balance vs ledger.

## 7. Your job as operator

**Daily (15–30 min):** ID review queue (aim 2 working days), support cases,
failed/held transfers, payout holds with reasons, fraud flags.
**Weekly:** three-way reconciliation — Paystack balance vs ledger vs member
liabilities; float buffer check (collections settle next working day, so
keep enough float to pay Friday pots before Monday settlement); late/default
list; Arkesel SMS balance.
**Monthly:** revenue vs costs, security review above, backup/export check,
rules or fee changes only with version bump + member re-acceptance.

## 8. Launch checklist — exact gates before real money

1. **Register Septnova** (ORC sole proprietorship ~GH₵130 + GH₵30 name
   search, Form A in person, GH₵70/year renewal). Paystack Starter
   (unregistered) has **no transfers** and a GH₵30,000 lifetime cap —
   payouts are impossible until Registered.
2. **Supabase live:** run migrations **001–011 in order**, Auth email
   confirmation ON, private ID bucket verified, RLS test with a real
   authenticated user trying to PATCH `is_admin` (must fail after 011).
3. **Env keys (names only, into Vercel):** `NEXT_PUBLIC_SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
   `PAYSTACK_SECRET_KEY` (test first), `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY`,
   `ARKESEL_API_KEY`, `ARKESEL_SENDER_ID=ESUSU`, `JWT_SECRET` (32+ random),
   `CRON_SECRET` (32+ random), `NEXT_PUBLIC_APP_URL`,
   `NEXT_PUBLIC_SUPPORT_EMAIL` (real inbox). Optional: `ANTHROPIC_API_KEY`.
4. **Paystack:** webhook URL `/api/webhooks/paystack`, transfers enabled,
   Registered business approved.
5. **Arkesel:** sender ID `ESUSU` registered, MoMo top-up.
6. **Test cycle on test keys, full script:** signup → OTP → ID upload →
   approve → create group → invite → join + accept rules → pay security
   money + first (check GH₵101.99-style gross-up) → all pay → complete
   round → instant payout net correct → early withdrawal → late fee split →
   default seizure + guarantor charge → exit with debt → refund partial →
   failed transfer → support freeze. Every receipt checked.
7. **Legal advice:** Bank of Ghana licensing position for pooled susu
   custody + Ghana Data Protection Act 843. Before public launch, not after.
8. **Then:** tiny pilot, one known group, small pot, daily reconciliation.
   Grow only after a full clean cycle.

**Verdict at final audit: code-ready for test-keys closed testing.
Real money NO-GO until gates 1–7 pass.** No forced MoMo debit exists;
fake ID, SIM swap and collusion are reduced, not eliminated.
