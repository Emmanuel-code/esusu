# eSusu — Rotating Savings Platform (Ghana-first)

A full-stack Next.js 14 application for rotating savings groups
(susu / tontine / njangi): members contribute each round, one member
collects the pot, and the rotation continues until everyone has
collected. Money moves through Paystack (mobile money, GHS).

---

## Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 14 App Router, React 18, TypeScript |
| State | Zustand + TanStack React Query |
| Database | Supabase (Postgres + Storage), RLS hardened in migration 007 |
| Auth | Phone OTP via Arkesel SMS, email/password, Google OAuth (Supabase). App JWTs (HS256) expire after **7 days**; Supabase tokens are also accepted by the API |
| Payments | Paystack initialize + HMAC-verified webhooks + transfers |
| ID Verify | **Manual admin review** (upload → admin approves/rejects). Smile Identity is not integrated; its webhook returns 503 unless `SMILE_WEBHOOK_SECRET` is configured |
| SMS | Arkesel (live username required in production; sandbox is refused) |
| AI | Claude advisor, **Premium only** (model via `ANTHROPIC_MODEL`) |
| Deploy | Vercel (daily cron via `vercel.json`) |

---

## Quick Start

```bash
cp .env.example .env.local   # fill in every required variable
npm install
npx supabase start           # local Supabase
npx supabase db push         # migrations 001–011 (009 = P0 money-leak fixes, 010 = monetization, 011 = security guards; all required)
npm run db:seed              # local only — refuses non-localhost URLs
npm run dev                  # http://localhost:3000
```

---

## Environment Variables

See `.env.example` for the full list. Key ones:

- `JWT_SECRET` — at least 32 random characters (shorter = auth fails closed)
- `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` + `SUPABASE_SERVICE_ROLE_KEY` (server-only)
- `PAYSTACK_SECRET_KEY` + `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY`
- `ARKESEL_API_KEY` + `ARKESEL_SENDER_ID=ESUSU` (Arkesel SMS for OTP/reminders; register the sender ID in the Arkesel dashboard, top up by MoMo)
- `ANTHROPIC_API_KEY` (Premium AI advisor)
- `CRON_SECRET` — required; `/api/cron/daily` fails closed when unset
- `SMILE_WEBHOOK_SECRET` — optional; leave unset for manual ID review

---

## Business Rules

1. **Collector exempt** — the collecting member does not pay their own
   round, so **pot = amount × (active members − 1)**.
2. **Installments** — members may partially pay; the server caps every
   charge at the amount still due.
3. **Server-derived amounts** — clients never set charge amounts or
   types beyond `contribution | collateral | late_fee | premium`.
   Premium is **GH₵49/month or GH₵399/year** all-in, priced server-side.
   Other charges add Paystack's **1.95% payment fee** on top, shown
   before paying; the pot is contributions only (fee is pass-through,
   ledger account `payment_fee_passthrough`). Early withdrawal fee
   has a **1% platform floor** (admin may set higher, never lower),
   booked as revenue only on confirmed transfer. **Late fees split
   50% group pot / 50% platform** (`rounds.late_fee_pot_credit`,
   migration 010; rules version 3).
4. **Payout** — completing a round transfers
   `verified cash collected − already withdrawn − commission` to the
   collector's default MoMo method. Manual mark-paid money (paid
   outside eSusu) never funds a payout. Commission is 2% of cash
   collected, **0% for Premium**. Short pots need explicit admin
   confirmation. The round advances only when Paystack confirms the
   transfer; failure reopens it. Platform balance is checked first.
5. **Premium early withdrawal** — Premium members may draw only from
   what others have already paid in; pending withdrawals reserve funds.
6. **Auto-start** — a group activates when all slots fill and all
   each member's collateral floor due is actually held (admin-set GH₵0 does not waive the floor for new/unproven members).
   Due dates follow the group frequency (daily/weekly/biweekly/monthly).
7. **No new members mid-cycle** — joins, invites and waitlist
   promotions only happen while the group is `filling`. Invited users
   are never force-enrolled; they accept via the join flow.
8. **Exit / forfeit debt** — exiting after collecting (pot or early
   withdrawal, even pending) records debt for every round still owed
   including an unpaid current round and late fees.
   Exiting before collecting leaves any collateral refund **pending**
   admin processing (it is not paid automatically).
9. **Late fees** — applied once after the grace period, cleared when
   the contribution is paid in full.
10. **Trust score** — 0–100: base 50 + up to 30 for on-time rate +
    up to 15 for rounds completed + up to 5 for payment streak
    − 20 per forfeit.

---

## API Routes

| Method | Route | Description |
|---|---|---|
| POST | `/api/auth/send-otp` | Send OTP via Arkesel SMS |
| POST | `/api/auth/verify-otp` | Verify OTP (5-attempt lockout) + issue 7-day JWT |
| POST | `/api/auth/login` / `/api/auth/signup` | Email auth + 7-day JWT |
| POST | `/api/auth/link-phone` | OTP-verified phone link/change |
| GET/POST | `/api/groups` | List my active groups / create group |
| GET | `/api/groups/:id` | Group detail (active members only) |
| POST | `/api/groups/:id/invite` | Pending invite (accept via join) |
| POST | `/api/groups/:id/exit` | Exit/forfeit with debt calculation |
| POST | `/api/groups/:id/mark-paid` | Admin records a cash payment (capped at due) |
| POST | `/api/groups/:id/promote` | Promote waitlist member (filling only) |
| POST | `/api/groups/:id/complete-round` | Pay out collector via Paystack transfer |
| POST | `/api/groups/join` | Join by invite code (filling only) |
| POST | `/api/payments/initiate` | Init Paystack charge (server-derived amount) |
| GET | `/api/payments/status/:ref` | Poll own payment status |
| POST | `/api/payments/withdraw` | Premium early withdrawal (transfer) |
| GET | `/api/payments/history` | Own transaction history |
| GET | `/api/payments/callback` | Paystack redirect — display only, never mutates |
| GET/PATCH | `/api/users/profile` | Profile (whitelisted fields; phone via OTP flow) |
| POST | `/api/users/verify-id` | Submit ID for manual review (private bucket) |
| POST | `/api/users/upload-avatar` | Upload avatar |
| GET/POST | `/api/users/payment-methods` | List / add payment methods |
| DELETE | `/api/users/payment-methods/:id` | Remove method |
| GET | `/api/users/notifications` | List notifications |
| PATCH | `/api/users/notifications/:id/read`, `/read-all` | Mark read |
| POST | `/api/ai` | Claude advisor (Premium, 20 req/hr) |
| GET | `/api/admin/overview` etc. | Admin only (`is_admin` checked server-side) |
| POST | `/api/webhooks/paystack` | HMAC-verified Paystack events (amount + currency checked) |
| POST | `/api/webhooks/smile` | 503 unless `SMILE_WEBHOOK_SECRET` configured |
| GET | `/api/cron/daily` | Late fees, reminders, premium expiry, payout reconciliation |

---

## Testing

```bash
npm test            # unit tests (business logic + phone normalization)
npx tsc --noEmit    # type check
npm run test:e2e    # Playwright (requires dev server)
```

---

## Deploy to Production

```bash
vercel --prod       # set all env vars in the Vercel dashboard first
npx supabase db push --project-ref your-project-ref
```

The daily cron runs via `vercel.json` and requires `CRON_SECRET`.

## Google Authentication Setup

1. **Google Cloud Console** — create an OAuth 2.0 Web client; add
   `https://your-project-ref.supabase.co/auth/v1/callback` as an
   authorized redirect URI.
2. **Supabase Dashboard → Authentication → Providers → Google** —
   enable it with the client ID/secret and set the site redirect URL.

## Database Functions

- `handle_new_user()` — trigger creating a `public.users` profile on signup
- `recalculate_trust_score(user_id)` — trust formula above
- `maybe_start_group(group_id)` — auto-start when full + collateral ready
- `advance_to_next_round(group_id)` — next collector, frequency due date,
  skips exited positions, completes the cycle at the end
- `increment_rate_limit(key, max, window_ms)` — atomic rate limiting

Security-definer functions are executable by the service role only;
direct anon/authenticated access cannot change privileged profile
fields, insert notifications, or read OTP/rate-limit/revenue tables
(migration `007_security_hardening.sql`).
