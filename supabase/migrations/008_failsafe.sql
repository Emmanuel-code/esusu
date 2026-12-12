-- 008: collect-and-run fail-safe, explicit rules acceptance,
-- fraud-prevention hardening. Additive/idempotent where practical.
-- API routes use the service role; new tables are service-role only
-- (RLS on, no anon/authenticated grants), like 007's internal tables.

-- ── Columns ───────────────────────────────────────────────
alter table users add column if not exists id_number_hash text;
alter table users add column if not exists fraud_hold boolean not null default false;
alter table users add column if not exists fraud_hold_reason text;
alter table users add column if not exists default_count int not null default 0;

alter table groups add column if not exists rules_version int not null default 2;

alter table group_members add column if not exists collateral_balance numeric(12,2) not null default 0;
alter table group_members add column if not exists collateral_seized_total numeric(12,2) not null default 0;
alter table group_members add column if not exists collateral_refunded_total numeric(12,2) not null default 0;
alter table group_members add column if not exists default_flag boolean not null default false;
alter table group_members add column if not exists defaulted_at timestamptz;
alter table group_members add column if not exists rules_version_accepted int;

-- Backfill collateral balances for members who already paid.
update group_members gm set collateral_balance = g.collateral
  from groups g
 where g.id = gm.group_id and gm.collateral_paid and gm.collateral_balance = 0
   and gm.collateral_seized_total = 0 and gm.collateral_refunded_total = 0;

-- One verified ID per account (phone/email already unique in 001/004).
create unique index if not exists users_id_number_hash_uidx
  on users (id_number_hash) where id_number_hash is not null;

-- ── Transactions: new ledger types ────────────────────────
do $$
begin
  alter table transactions drop constraint if exists transactions_type_check;
  alter table transactions add constraint transactions_type_check
    check (type in ('contribution','withdrawal','collateral','late_fee','refund',
                    'payout','premium','debt_repayment','guarantor_charge',
                    'collateral_seize','ledger_correction'));
exception when others then
  raise notice 'transactions type check update skipped: %', sqlerrm;
end $$;

-- ── Debt ledger ───────────────────────────────────────────
create table if not exists member_debts (
  id            uuid primary key default uuid_generate_v4(),
  group_id      uuid references groups(id),
  member_id     uuid references group_members(id),
  user_id       uuid not null references users(id),
  kind          text not null check (kind in ('default','exit','guarantor','correction')),
  principal     numeric(12,2) not null check (principal >= 0),
  seized_offset numeric(12,2) not null default 0 check (seized_offset >= 0),
  repaid        numeric(12,2) not null default 0 check (repaid >= 0),
  status        text not null default 'open' check (status in ('open','cleared')),
  reason        text,
  source_key    text not null unique,
  created_at    timestamptz not null default now(),
  cleared_at    timestamptz
);
create index if not exists member_debts_user_idx on member_debts(user_id, status);
create index if not exists member_debts_group_idx on member_debts(group_id);

create table if not exists debt_repayments (
  id              uuid primary key default uuid_generate_v4(),
  debt_id         uuid not null references member_debts(id),
  user_id         uuid not null references users(id),
  transaction_id  uuid references transactions(id),
  amount          numeric(12,2) not null check (amount > 0),
  status          text not null default 'pending' check (status in ('pending','success','failed')),
  idempotency_key text not null unique,
  created_at      timestamptz not null default now()
);

-- ── Collateral seizures (audit trail) ─────────────────────
create table if not exists collateral_seizures (
  id                 uuid primary key default uuid_generate_v4(),
  group_id           uuid not null references groups(id),
  member_id          uuid not null references group_members(id),
  user_id            uuid not null references users(id),
  debt_id            uuid references member_debts(id),
  amount             numeric(12,2) not null check (amount > 0),
  owed_before        numeric(12,2) not null,
  collateral_before  numeric(12,2) not null,
  remainder          numeric(12,2) not null,
  reason             text,
  idempotency_key    text not null unique,
  created_at         timestamptz not null default now()
);

-- ── Guarantors ────────────────────────────────────────────
create table if not exists group_guarantors (
  id                  uuid primary key default uuid_generate_v4(),
  group_id            uuid not null references groups(id) on delete cascade,
  member_id           uuid not null references group_members(id),       -- collector covered
  guarantor_member_id uuid not null references group_members(id),
  guarantor_user_id   uuid not null references users(id),
  cap_amount          numeric(12,2) not null check (cap_amount >= 0),
  charged_amount      numeric(12,2) not null default 0 check (charged_amount >= 0),
  status              text not null default 'pending'
                      check (status in ('pending','accepted','declined','charged','released')),
  consent_text        text,
  requested_by        uuid references users(id),
  accepted_at         timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (member_id <> guarantor_member_id)
);
-- One live guarantor arrangement per collector per group.
create unique index if not exists group_guarantors_live_uidx
  on group_guarantors (group_id, member_id)
  where status in ('pending','accepted','charged');
create index if not exists group_guarantors_guarantor_idx
  on group_guarantors (guarantor_user_id, status);

-- ── Rules acceptance (who, group, version, when) ──────────
create table if not exists rules_acceptances (
  id            uuid primary key default uuid_generate_v4(),
  user_id       uuid not null references users(id),
  group_id      uuid references groups(id),
  rules_version int not null,
  group_rules   jsonb not null default '{}',
  accepted_at   timestamptz not null default now()
);
create unique index if not exists rules_acceptances_uidx
  on rules_acceptances (user_id, coalesce(group_id, '00000000-0000-0000-0000-000000000000'::uuid), rules_version);

-- ── Fraud flags, payout holds, admin audit ────────────────
create table if not exists fraud_flags (
  id          uuid primary key default uuid_generate_v4(),
  user_id     uuid references users(id),
  group_id    uuid references groups(id),
  kind        text not null,
  detail      text not null,
  status      text not null default 'open' check (status in ('open','dismissed','actioned')),
  source_key  text not null unique,
  created_at  timestamptz not null default now(),
  resolved_by uuid references users(id),
  resolved_at timestamptz,
  resolution  text
);
create index if not exists fraud_flags_status_idx on fraud_flags(status, created_at desc);

create table if not exists payout_holds (
  id                uuid primary key default uuid_generate_v4(),
  user_id           uuid not null references users(id),
  group_id          uuid references groups(id),
  payment_method_id uuid references payment_methods(id),
  reason            text not null,
  detail            text,
  status            text not null default 'open' check (status in ('open','released','rejected')),
  source_key        text not null,
  created_at        timestamptz not null default now(),
  resolved_by       uuid references users(id),
  resolved_at       timestamptz,
  resolution        text
);
create unique index if not exists payout_holds_open_uidx
  on payout_holds (source_key) where status = 'open';

create table if not exists admin_audit_log (
  id          uuid primary key default uuid_generate_v4(),
  actor_id    uuid references users(id),
  action      text not null,
  target_type text,
  target_id   text,
  group_id    uuid references groups(id),
  detail      jsonb not null default '{}',
  reason      text,
  created_at  timestamptz not null default now()
);
create index if not exists admin_audit_log_created_idx on admin_audit_log(created_at desc);

-- Service-role only: no direct anon/authenticated access.
alter table member_debts enable row level security;
alter table debt_repayments enable row level security;
alter table collateral_seizures enable row level security;
alter table group_guarantors enable row level security;
alter table rules_acceptances enable row level security;
alter table fraud_flags enable row level security;
alter table payout_holds enable row level security;
alter table admin_audit_log enable row level security;
revoke all on member_debts, debt_repayments, collateral_seizures,
  group_guarantors, rules_acceptances, fraud_flags, payout_holds,
  admin_audit_log from anon, authenticated;

-- Privileged-column guard: new fraud/default fields too.
create or replace function public.prevent_privileged_user_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_user in ('anon', 'authenticated') then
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
       or new.id is distinct from old.id then
      raise exception 'Privileged profile fields cannot be changed directly';
    end if;
  end if;
  return new;
end; $$;
revoke execute on function public.prevent_privileged_user_update() from public, anon, authenticated;

-- Trust score: defaults cost more than a plain forfeit.
create or replace function public.recalculate_trust_score(p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_on_time int; v_total int; v_rounds int; v_forfeits int; v_streak int; v_defaults int; v_score int;
begin
  select on_time_payments, total_payments, rounds_completed, streak, coalesce(default_count,0)
    into v_on_time, v_total, v_rounds, v_streak, v_defaults
  from users where id = p_user_id;
  if not found then return; end if;
  select count(*) into v_forfeits from group_members
   where user_id = p_user_id and status = 'forfeit';
  v_score := 50;
  if coalesce(v_total, 0) > 0 then
    v_score := v_score + round((v_on_time::numeric / v_total) * 30);
  end if;
  v_score := v_score + least(coalesce(v_rounds, 0) * 2, 15);
  v_score := v_score + least(coalesce(v_streak, 0), 5);
  v_score := v_score - (v_forfeits * 20) - (coalesce(v_defaults,0) * 15);
  v_score := greatest(0, least(100, v_score));
  update users set trust_score = v_score, updated_at = now() where id = p_user_id;
end; $$;
revoke execute on function public.recalculate_trust_score(uuid) from public, anon, authenticated;

-- ── Rotation holdback at cycle start ──────────────────────
-- Positions are re-assigned by the server rule when the cycle starts:
-- proven first, new last, open-debt/default at the very end. The
-- creator is sorted by the same rule (no self-favour), and the final
-- order is written to the group log for every member to see.
create or replace function public.maybe_start_group(p_group_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_group groups%rowtype;
  v_active_count int;
  v_ready_count int;
  v_collector uuid;
  v_due date;
  v_order text;
begin
  select * into v_group from groups where id = p_group_id and cycle_status = 'filling';
  if not found then return; end if;

  select count(*) into v_active_count from group_members
   where group_id = p_group_id and status = 'active' and not waitlist;
  select count(*) into v_ready_count from group_members
   where group_id = p_group_id and status = 'active' and not waitlist
     and (collateral_paid or v_group.collateral = 0);
  if v_active_count < v_group.max_members or v_ready_count < v_group.max_members then
    return;
  end if;

  -- Park positions out of the way, then assign 1..n by the rule.
  update group_members set position = position + 1000
   where group_id = p_group_id and status = 'active' and not waitlist;
  with ranked as (
    select gm.id,
      row_number() over (
        order by
          case when not v_group.new_member_collect_last then 0
               when gm.default_flag or exists (
                 select 1 from member_debts d
                  where d.user_id = gm.user_id and d.status = 'open'
                    and d.principal - d.seized_offset - d.repaid > 0)
               then 2
               when coalesce(u.rounds_completed,0) >= 1 or coalesce(u.total_payments,0) >= 6
               then 0 else 1 end,
          case when v_group.new_member_collect_last then coalesce(u.rounds_completed,0) else 0 end desc,
          case when v_group.new_member_collect_last then coalesce(u.trust_score,50) else 0 end desc,
          u.created_at asc,
          gm.joined_at asc,
          gm.id asc
      ) as rn
    from group_members gm join users u on u.id = gm.user_id
   where gm.group_id = p_group_id and gm.status = 'active' and not gm.waitlist
  )
  update group_members gm set position = ranked.rn
    from ranked where gm.id = ranked.id;

  select string_agg(coalesce(u.name,'Member') || ' #' || gm.position, ', ' order by gm.position)
    into v_order
    from group_members gm join users u on u.id = gm.user_id
   where gm.group_id = p_group_id and gm.status = 'active' and not gm.waitlist;

  select id into v_collector from group_members
   where group_id = p_group_id and status = 'active' and not waitlist and position = 1;
  if v_collector is null then return; end if;

  v_due := (current_date + public.susu_frequency_interval(v_group.frequency))::date;
  update groups set cycle_status = 'active', current_round = 1,
    start_date = current_date, next_payout_date = v_due, updated_at = now()
   where id = p_group_id;

  insert into rounds (group_id, round_number, collector_id, due_date, total_pot)
  values (p_group_id, 1, v_collector, v_due,
          v_group.amount * greatest(v_active_count - 1, 0))
  on conflict (group_id, round_number) do nothing;

  insert into round_contributions (round_id, member_id, amount_due, due_date, is_exempt)
  select r.id, gm.id, case when gm.id = v_collector then 0 else v_group.amount end,
         v_due, gm.id = v_collector
    from rounds r, group_members gm
   where r.group_id = p_group_id and r.round_number = 1
     and gm.group_id = p_group_id and gm.status = 'active' and not gm.waitlist
  on conflict (round_id, member_id) do nothing;

  -- Apply pay-before-join prepaid balances to round 1.
  update round_contributions rc set
    amount_paid = least(rc.amount_due, gm.prepaid_balance),
    paid_at = case when gm.prepaid_balance >= rc.amount_due and rc.amount_due > 0 then now() else rc.paid_at end
    from rounds r, group_members gm
   where rc.round_id = r.id and r.group_id = p_group_id and r.round_number = 1
     and gm.id = rc.member_id and not rc.is_exempt and gm.prepaid_balance > 0;
  update group_members gm set prepaid_balance = greatest(0, gm.prepaid_balance - rc.amount_paid)
    from rounds r, round_contributions rc
   where r.group_id = p_group_id and r.round_number = 1 and rc.round_id = r.id
     and gm.id = rc.member_id and not rc.is_exempt;

  insert into group_logs (group_id, user_id, type, text)
  values (p_group_id, null, 'start',
    'Group filled and ready! Cycle auto-started. Collection order set by eSusu rule (proven first, new members last): ' || coalesce(v_order,''));
end; $$;
revoke execute on function public.maybe_start_group(uuid) from public, anon, authenticated;

-- ── Admin-configurable group rules (platform floors apply) ──
alter table groups add column if not exists pay_before_join boolean not null default false;
alter table groups add column if not exists guarantor_required boolean not null default true;
alter table groups add column if not exists early_withdrawal_allowed boolean not null default true;
alter table groups add column if not exists early_withdrawal_fee_percent numeric(4,2) not null default 0;
alter table groups add column if not exists new_member_collect_last boolean not null default true;
alter table group_members add column if not exists collateral_due numeric(12,2);
alter table group_members add column if not exists prepaid_balance numeric(12,2) not null default 0;
update group_members gm set collateral_due = g.collateral from groups g where g.id = gm.group_id and gm.collateral_due is null;

do $$
begin
  alter table group_members drop constraint if exists group_members_status_check;
  alter table group_members add constraint group_members_status_check
    check (status in ('active','forfeit','exited','waitlist','suspended','pending_payment'));
  alter table transactions drop constraint if exists transactions_type_check;
  alter table transactions add constraint transactions_type_check
    check (type in ('contribution','withdrawal','collateral','late_fee','refund',
                    'payout','premium','debt_repayment','guarantor_charge',
                    'collateral_seize','ledger_correction','upfront'));
exception when others then
  raise notice '008 constraint update skipped: %', sqlerrm;
end $$;
alter table groups add column if not exists trusted_circle boolean not null default false;
