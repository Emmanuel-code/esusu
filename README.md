# Susu App — Company-Grade West African Rotating Savings Platform

A full-stack Next.js 14 application for managing rotating savings groups (Susu/tontine/njangi) across West Africa.

---

## Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 14 App Router, React 18, TypeScript |
| State | Zustand + TanStack React Query |
| Database | Supabase (Postgres + Realtime + Storage) |
| Auth | Phone OTP (Twilio) + Google OAuth (Supabase) |
| Payments | Paystack inline + webhooks |
| ID Verify | Smile Identity |
| SMS | Africa's Talking |
| AI | Claude (claude-sonnet-4-20250514) |
| Deploy | Vercel (cron via vercel.json) |

---

## Quick Start

```bash
# 1. Copy and fill env vars
cp .env.example .env.local

# 2. Install
npm install

# 3. Start Supabase locally
npx supabase start

# 4. Run migrations (creates all tables + stored procedures)
npx supabase db push

# 5. Seed dev data
npm run db:seed

# 6. Start dev server
npm run dev
# → http://localhost:3000
```

---

## Required Environment Variables

See `.env.example` for all variables. Key ones:

- `JWT_SECRET` — at least 32 random characters
- `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` + `SUPABASE_SERVICE_ROLE_KEY`
- `PAYSTACK_SECRET_KEY` + `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY`
- `TWILIO_ACCOUNT_SID` + `TWILIO_AUTH_TOKEN` + `TWILIO_VERIFY_SERVICE_SID`
- `AFRICAS_TALKING_API_KEY` + `AFRICAS_TALKING_USERNAME`
- `ANTHROPIC_API_KEY`
- `CRON_SECRET` — random string for securing `/api/cron/daily`

---

## Business Rules

1. **Collector exempt** — The collecting member does NOT pay their own round
2. **Installment payments** — Members can partially pay; balance carries forward
3. **Premium early withdrawal** — Premium members can draw from what others have already paid in (not the full pot)
4. **Auto-start** — Group activates automatically once all slots fill AND all collateral is confirmed
5. **No new members** — Once cycle is `active`, no new members allowed (waitlist only)
6. **Forfeit debt** — If a member exits after collecting: debt = remaining rounds × contribution; collateral seized
7. **Trust score** — 0–100: +3 full payment, +1 partial, −35 forfeit, −10 voluntary exit

---

## API Routes

| Method | Route | Description |
|---|---|---|
| POST | `/api/auth/send-otp` | Send OTP via Twilio (AT fallback) |
| POST | `/api/auth/verify-otp` | Verify OTP + issue 30-day JWT |
| GET | `/api/groups` | List user's groups (two-step query) |
| POST | `/api/groups` | Create group |
| GET | `/api/groups/:id` | Group detail with members, rounds, contributions |
| POST | `/api/groups/:id/invite` | Invite member (pending invite if user not found) |
| POST | `/api/groups/:id/exit` | Exit/forfeit member with debt calculation |
| POST | `/api/groups/:id/mark-paid` | Admin mark contribution as paid |
| POST | `/api/groups/:id/promote` | Promote waitlist member |
| POST | `/api/groups/:id/complete-round` | Advance to next round |
| POST | `/api/groups/join` | Join by invite code |
| POST | `/api/payments/initiate` | Init Paystack transaction |
| GET | `/api/payments/status/:ref` | Poll payment status |
| POST | `/api/payments/withdraw` | Premium early withdrawal |
| GET | `/api/payments/history` | Transaction history |
| GET | `/api/payments/callback` | Paystack redirect handler |
| GET | `/api/users/profile` | Get profile |
| PATCH | `/api/users/profile` | Update name / avatar URL |
| POST | `/api/users/verify-id` | Submit ID via Smile Identity |
| POST | `/api/users/upload-avatar` | Upload avatar to Supabase Storage |
| GET | `/api/users/payment-methods` | List payment methods |
| POST | `/api/users/payment-methods` | Add payment method |
| DELETE | `/api/users/payment-methods/:id` | Remove method |
| GET | `/api/users/notifications` | List notifications |
| PATCH | `/api/users/notifications/:id/read` | Mark one read |
| PATCH | `/api/users/notifications/read-all` | Mark all read |
| POST | `/api/ai` | Claude AI advisor (20 req/hr rate limit) |
| POST | `/api/webhooks/paystack` | HMAC-verified Paystack events |
| POST | `/api/webhooks/smile` | Smile Identity verification results |
| GET | `/api/cron/daily` | Daily: late fees, reminders, premium expiry |

---

## Testing

```bash
# Unit tests (business logic — no env vars needed)
npm test

# E2E tests (requires dev server running)
npm run test:e2e

# E2E with UI
npm run test:e2e:ui
```

---

## Deploy to Production

```bash
# 1. Push to Vercel
vercel --prod

# 2. Set all env vars in Vercel dashboard

# 3. Run migrations against prod Supabase
npx supabase db push --project-ref your-project-ref

# 4. Cron job runs daily at 08:00 UTC automatically via vercel.json
```

---

## Google Authentication Setup

To use Google Sign-in, you must configure the provider in your Supabase Dashboard:

1.  **Google Cloud Console**:
    -   Create a project and go to "APIs & Services" > "Credentials".
    -   Create an "OAuth 2.0 Client ID" for a "Web application".
    -   Add `https://your-project-ref.supabase.co/auth/v1/callback` to the **Authorized redirect URIs**.
    -   Note down your **Client ID** and **Client Secret**.

2.  **Supabase Dashboard**:
    -   Go to **Authentication** > **Providers** > **Google**.
    -   Enable the provider and paste your Client ID and Client Secret.
    -   Set the redirect URL in Site Settings to follow your environment (e.g. `https://susu.vercel.app/auth/callback`).

---

## Environment Differentiation

The app automatically detects if it's running in **Development** or **Production** mode:

- **Development Mode**:
  - Displays a "DEVELOPMENT MODE" badge in the UI.
  - Admin dashboard shows a "DEVELOPMENT" tag.
  - Dynamic URLs (sitemap/robots) point to `localhost:3000`.
- **Production Mode**:
  - No development badges.
  - System logs and metrics reflect live data.
  - Dynamic URLs point to your Vercel custom domain.

---

## Database Stored Procedures & Triggers

- `handle_new_user()` — (Trigger) Automatically creates a `public.users` profile when a user signs up via any method.

- `recalculate_trust_score(user_id)` — Recalculates and persists trust score
- `maybe_start_group(group_id)` — Auto-starts group if full + all collateral paid
- `advance_to_next_round(group_id)` — Advances cycle or marks complete

---

## Supabase Realtime Subscriptions

The app subscribes to:
- `group_members` — member status changes
- `round_contributions` — payment updates
- `group_logs` — new activity
- `transactions` — payment confirmations
- `notifications` — new notifications for current user
