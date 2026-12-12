-- 011: security P0/P1 fixes (audit 2026-12-12).
--
-- ROOT CAUSE fixed here: the guard triggers from 007/008/009 are
-- SECURITY DEFINER, so inside them current_user is the function OWNER
-- (postgres), never 'anon'/'authenticated' — the guards never fired
-- and any signed-in user could PATCH privileged columns straight
-- through PostgREST (is_admin, is_premium, trust_score, ...).
-- auth.role() reads the JWT role claim, which survives SECURITY
-- DEFINER, so it is the correct test. Service-role requests carry
-- role 'service_role' and direct SQL/migrations carry no role, so
-- server routes and migrations are unaffected.
--
-- Defense in depth: column-level UPDATE grants below mean anon /
-- authenticated cannot even attempt to write privileged columns,
-- trigger or no trigger. RLS policies from 003/007/009 still apply
-- on top (row ownership). service_role keeps full access.

-- ── token_version: app-JWT revocation counter ──────────────
-- Bumped on sensitive account changes (phone re-link); requireAuth
-- rejects app JWTs whose tv claim no longer matches. Old JWTs
-- without a tv claim are treated as 0, matching this default.
alter table users add column if not exists token_version int not null default 0;

-- ── Users: privileged-column guard, now actually firing ────
create or replace function public.prevent_privileged_user_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.role() in ('anon', 'authenticated') then
    if new.is_admin is distinct from old.is_admin
       or new.is_premium is distinct from old.is_premium
       or new.premium_plan is distinct from old.premium_plan
       or new.premium_expires_at is distinct from old.premium_expires_at
       or new.trust_score is distinct from old.trust_score
       or new.verification_status is distinct from old.verification_status
       or new.id_document_type is distinct from old.id_document_type
       or new.id_document_url is distinct from old.id_document_url
       or new.id_number_hash is distinct from old.id_number_hash
       or new.fraud_hold is distinct from old.fraud_hold
       or new.fraud_hold_reason is distinct from old.fraud_hold_reason
       or new.default_count is distinct from old.default_count
       or new.smile_reference is distinct from old.smile_reference
       or new.total_contributed is distinct from old.total_contributed
       or new.total_collected is distinct from old.total_collected
       or new.on_time_payments is distinct from old.on_time_payments
       or new.total_payments is distinct from old.total_payments
       or new.rounds_completed is distinct from old.rounds_completed
       or new.streak is distinct from old.streak
       or new.phone is distinct from old.phone
       or new.email is distinct from old.email
       or new.country_code is distinct from old.country_code
       or new.account_frozen is distinct from old.account_frozen
       or new.account_frozen_reason is distinct from old.account_frozen_reason
       or new.beneficiary_name is distinct from old.beneficiary_name
       or new.beneficiary_phone is distinct from old.beneficiary_phone
       or new.token_version is distinct from old.token_version
       or new.id is distinct from old.id then
      raise exception 'Privileged profile fields cannot be changed directly';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists users_prevent_privileged_update on users;
create trigger users_prevent_privileged_update
  before update on users
  for each row execute procedure public.prevent_privileged_user_update();
revoke execute on function public.prevent_privileged_user_update() from public, anon, authenticated;

-- Column grants: authenticated may update only cosmetic profile
-- fields directly; everything else is server-route (service_role)
-- territory. anon gets no UPDATE at all.
revoke update on users from public, anon, authenticated;
grant update (name, avatar_url, last_seen_at, updated_at) on users to authenticated;
grant all on users to service_role;

-- ── Notifications: mark-read only, guard now firing ────────
create or replace function public.notifications_read_only_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.role() in ('anon', 'authenticated') then
    if new.user_id is distinct from old.user_id
       or new.type is distinct from old.type
       or new.title is distinct from old.title
       or new.body is distinct from old.body
       or new.action_url is distinct from old.action_url
       or new.id is distinct from old.id
       or new.created_at is distinct from old.created_at then
      raise exception 'Only the read flag can be changed directly';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists notifications_read_only_guard on notifications;
create trigger notifications_read_only_guard
  before update on notifications
  for each row execute procedure public.notifications_read_only_guard();
revoke execute on function public.notifications_read_only_guard() from public, anon, authenticated;

revoke update on notifications from public, anon, authenticated;
grant update (read) on notifications to authenticated;
grant all on notifications to service_role;

-- ── Payment methods: recipient code + owner server-managed ─
create or replace function public.guard_payment_method()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.role() in ('anon', 'authenticated') then
    if tg_op = 'INSERT' and new.paystack_authorization_code is not null then
      raise exception 'paystack_authorization_code is server-managed';
    end if;
    if tg_op = 'UPDATE' and (new.paystack_authorization_code is distinct from old.paystack_authorization_code
        or new.user_id is distinct from old.user_id
        or new.id is distinct from old.id) then
      raise exception 'paystack_authorization_code and owner are server-managed';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists guard_payment_method_trg on payment_methods;
create trigger guard_payment_method_trg
  before insert or update on payment_methods
  for each row execute procedure public.guard_payment_method();
revoke execute on function public.guard_payment_method() from public, anon, authenticated;

-- Column grants (columns per 001: id, user_id, type, provider,
-- number, label, is_default, paystack_authorization_code,
-- created_at). UPDATE excludes paystack_authorization_code and
-- user_id. INSERT must include user_id (NOT NULL, no default) but
-- the pm_insert_own RLS policy pins it to auth.uid(), and
-- paystack_authorization_code is excluded so it can never be
-- planted directly.
revoke insert, update on payment_methods from public, anon, authenticated;
grant insert (user_id, type, provider, number, label, is_default)
  on payment_methods to authenticated;
grant update (type, provider, number, label, is_default)
  on payment_methods to authenticated;
grant all on payment_methods to service_role;

-- ── platform_revenue: one revenue row per source transaction ─
-- Replay/double-webhook protection. If legacy duplicates already
-- exist the index creation is skipped with a notice (same pattern
-- as 007) — dedupe, then re-run this statement manually.
do $$ begin
  create unique index if not exists platform_revenue_source_tx_uidx
    on platform_revenue (source_tx_id)
    where source_tx_id is not null;
exception when unique_violation then
  raise notice 'platform_revenue_source_tx_uidx skipped: duplicate source_tx_id rows exist — dedupe and create manually';
end $$;

-- ── Money sanity checks ─────────────────────────────────────
-- NOT VALID: enforced on every new/updated row immediately, but
-- legacy rows that already violate them cannot break this
-- migration. After cleaning any legacy violations, validate with:
--   alter table <t> validate constraint <name>;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'users_balances_nonnegative') then
    alter table users add constraint users_balances_nonnegative
      check (total_contributed >= 0 and total_collected >= 0
             and token_version >= 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'group_members_balances_nonnegative') then
    alter table group_members add constraint group_members_balances_nonnegative
      check (collateral_balance >= 0 and prepaid_balance >= 0
             and collateral_seized_total >= 0
             and collateral_refunded_total >= 0
             and (collateral_due is null or collateral_due >= 0)) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contributions_cash_nonnegative') then
    alter table round_contributions add constraint contributions_cash_nonnegative
      check (cash_paid >= 0 and manual_paid >= 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'transactions_refund_sane') then
    alter table transactions add constraint transactions_refund_sane
      check (refunded_amount >= 0 and refunded_amount <= amount) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'group_guarantors_charged_within_cap') then
    alter table group_guarantors add constraint group_guarantors_charged_within_cap
      check (charged_amount <= cap_amount) not valid;
  end if;
end $$;
