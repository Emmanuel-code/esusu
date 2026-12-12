-- 009: P0 money-leak fixes (total audit 2026-12-12). Additive where
-- practical; routes fail closed if this migration is not applied.

-- Trust: new accounts start neutral (50), never guarantor-grade (65+).
alter table users alter column trust_score set default 50;
update users set trust_score = 50
 where trust_score = 80 and coalesce(total_payments,0) = 0
   and coalesce(rounds_completed,0) = 0;

-- Beneficiary / death-incapacity minimum flow.
alter table users add column if not exists beneficiary_name text;
alter table users add column if not exists beneficiary_phone text;
alter table users add column if not exists account_frozen boolean not null default false;
alter table users add column if not exists account_frozen_reason text;
alter table groups add column if not exists frozen boolean not null default false;
alter table groups add column if not exists frozen_reason text;

-- Verified cash vs manual (admin mark-paid) money. Payouts may only
-- draw on cash_paid: Paystack-confirmed contributions, applied prepaid,
-- and seized collateral allocated to the round. Manual marks satisfy
-- the member's obligation on paper but never mint payout money.
alter table round_contributions add column if not exists cash_paid numeric(12,2) not null default 0;
alter table round_contributions add column if not exists manual_paid numeric(12,2) not null default 0;
update round_contributions set cash_paid = amount_paid where cash_paid = 0 and amount_paid > 0;

-- Round payout lock + settlement state.
alter table rounds add column if not exists lock_version int not null default 0;
do $$ begin
  alter table rounds drop constraint if exists rounds_status_check;
  alter table rounds add constraint rounds_status_check
    check (status in ('open','payout_pending','paid_out','skipped'));
exception when others then raise notice 'rounds status: %', sqlerrm; end $$;

-- Transactions: partial refunds, expiry of charge reservations.
alter table transactions add column if not exists refunded_amount numeric(12,2) not null default 0;
alter table transactions add column if not exists expires_at timestamptz;
do $$ begin
  alter table transactions drop constraint if exists transactions_status_check;
  alter table transactions add constraint transactions_status_check
    check (status in ('pending','processing','success','failed','refunded','partially_refunded','reversed'));
exception when others then raise notice 'tx status: %', sqlerrm; end $$;
create index if not exists tx_pending_idx on transactions(status, initiated_at)
  where status in ('pending','processing');

-- Double-entry ledger. Every confirmed cash movement writes balanced
-- debit/credit rows under a unique source_key (replay-safe).
create table if not exists ledger_entries (
  id uuid primary key default uuid_generate_v4(),
  transaction_id uuid references transactions(id),
  group_id uuid references groups(id),
  user_id uuid references users(id),
  account text not null,
  debit numeric(12,2) not null default 0 check (debit >= 0),
  credit numeric(12,2) not null default 0 check (credit >= 0),
  currency text not null default 'GHS',
  source_key text not null,
  memo text,
  created_at timestamptz not null default now(),
  check (debit = 0 or credit = 0)
);
create unique index if not exists ledger_source_account_uidx
  on ledger_entries(source_key, account);
create index if not exists ledger_group_idx on ledger_entries(group_id, created_at);
alter table ledger_entries enable row level security;
revoke all on ledger_entries from anon, authenticated;

-- Support / dispute / death cases: a real channel even with no
-- support email configured. Creating a death/dispute case freezes
-- the group (routes enforce) until an admin resolves it.
create table if not exists support_cases (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references users(id),
  group_id uuid references groups(id),
  kind text not null check (kind in ('support','dispute','death','incapacity','data','payment')),
  contact text not null,
  subject text not null,
  body text not null,
  status text not null default 'open' check (status in ('open','in_review','resolved','rejected')),
  resolution text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references users(id)
);
create index if not exists support_cases_status_idx on support_cases(status, created_at desc);
alter table support_cases enable row level security;
revoke all on support_cases from anon, authenticated;

-- P0-4: never trust user_metadata for phone. Only the auth-verified
-- phone (new.phone) is copied; email signups get no phone until OTP.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.users (id, phone, email, name, avatar_url, country_code, trust_score)
  values (
    new.id,
    nullif(new.phone, ''),
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    new.raw_user_meta_data->>'avatar_url',
    '+233',
    50
  )
  on conflict (id) do nothing;
  return new;
end; $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- P0-3: payment_methods column guard. Direct PostgREST writes can
-- never plant/change the Paystack recipient code or owner; only the
-- service role (server routes) may set paystack_authorization_code.
create or replace function public.guard_payment_method()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_user in ('anon','authenticated') then
    if tg_op = 'INSERT' and new.paystack_authorization_code is not null then
      raise exception 'paystack_authorization_code is server-managed';
    end if;
    if tg_op = 'UPDATE' and (new.paystack_authorization_code is distinct from old.paystack_authorization_code
        or new.user_id is distinct from old.user_id) then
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

drop policy if exists "Users can manage their own payment methods" on payment_methods;
drop policy if exists "pm_select_own" on payment_methods;
drop policy if exists "pm_insert_own" on payment_methods;
drop policy if exists "pm_update_own" on payment_methods;
drop policy if exists "pm_delete_own" on payment_methods;
create policy "pm_select_own" on payment_methods for select using (auth.uid() = user_id);
create policy "pm_insert_own" on payment_methods for insert with check (auth.uid() = user_id);
create policy "pm_update_own" on payment_methods for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "pm_delete_own" on payment_methods for delete using (auth.uid() = user_id);

-- P1 privacy: co-members no longer dump full user rows via RLS.
drop policy if exists "Users can view members of their same groups" on users;

-- P0-5: collateral floor at cycle start. Ready = collateral balance
-- actually covers this member's floor due (collateral_due), not
-- merely group.collateral = 0 or a stale collateral_paid flag.
-- (maybe_start_group recreated from 008 with only the ready test and
-- prepaid cash_paid application changed.)
create or replace function public.maybe_start_group(p_group_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_group groups%rowtype; v_active_count int; v_ready_count int;
  v_collector uuid; v_due date; v_order text;
begin
  select * into v_group from groups where id = p_group_id and cycle_status = 'filling';
  if not found then return; end if;
  if v_group.frozen then return; end if;
  select count(*) into v_active_count from group_members
   where group_id = p_group_id and status = 'active' and not waitlist;
  select count(*) into v_ready_count from group_members
   where group_id = p_group_id and status = 'active' and not waitlist
     and coalesce(collateral_balance,0) >= coalesce(collateral_due, v_group.collateral, 0)
     and (coalesce(collateral_due, v_group.collateral, 0) = 0 or collateral_paid);
  if v_active_count < v_group.max_members or v_ready_count < v_group.max_members then
    return;
  end if;
  update group_members set position = position + 1000
   where group_id = p_group_id and status = 'active' and not waitlist;
  with ranked as (
    select gm.id, row_number() over (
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
          u.created_at asc, gm.joined_at asc, gm.id asc
      ) as rn
    from group_members gm join users u on u.id = gm.user_id
   where gm.group_id = p_group_id and gm.status = 'active' and not gm.waitlist
  )
  update group_members gm set position = ranked.rn from ranked where gm.id = ranked.id;
  select string_agg(coalesce(u.name,'Member') || ' #' || gm.position, ', ' order by gm.position)
    into v_order from group_members gm join users u on u.id = gm.user_id
   where gm.group_id = p_group_id and gm.status = 'active' and not gm.waitlist;
  select id into v_collector from group_members
   where group_id = p_group_id and status = 'active' and not waitlist and position = 1;
  if v_collector is null then return; end if;
  v_due := (current_date + public.susu_frequency_interval(v_group.frequency))::date;
  update groups set cycle_status = 'active', current_round = 1,
    start_date = current_date, next_payout_date = v_due, updated_at = now()
   where id = p_group_id;
  insert into rounds (group_id, round_number, collector_id, due_date, total_pot)
  values (p_group_id, 1, v_collector, v_due, v_group.amount * greatest(v_active_count - 1, 0))
  on conflict (group_id, round_number) do nothing;
  insert into round_contributions (round_id, member_id, amount_due, due_date, is_exempt)
  select r.id, gm.id, case when gm.id = v_collector then 0 else v_group.amount end,
         v_due, gm.id = v_collector
    from rounds r, group_members gm
   where r.group_id = p_group_id and r.round_number = 1
     and gm.group_id = p_group_id and gm.status = 'active' and not gm.waitlist
  on conflict (round_id, member_id) do nothing;
  -- Prepaid is verified cash: it funds the pot (cash_paid). The
  -- round-1 collector's prepaid is NOT consumed (exempt) and stays
  -- for their next non-exempt round.
  update round_contributions rc set
    amount_paid = least(rc.amount_due, gm.prepaid_balance),
    cash_paid = least(rc.amount_due, gm.prepaid_balance),
    paid_at = case when gm.prepaid_balance >= rc.amount_due and rc.amount_due > 0 then now() else rc.paid_at end
    from rounds r, group_members gm
   where rc.round_id = r.id and r.group_id = p_group_id and r.round_number = 1
     and gm.id = rc.member_id and not rc.is_exempt and gm.prepaid_balance > 0;
  update group_members gm set prepaid_balance = greatest(0, gm.prepaid_balance - rc.cash_paid)
    from rounds r, round_contributions rc
   where r.group_id = p_group_id and r.round_number = 1 and rc.round_id = r.id
     and gm.id = rc.member_id and not rc.is_exempt;
  insert into group_logs (group_id, user_id, type, text)
  values (p_group_id, null, 'start',
    'Group filled and ready! Cycle auto-started. Collection order set by eSusu rule (proven first, new members last): ' || coalesce(v_order,''));
end; $$;
revoke execute on function public.maybe_start_group(uuid) from public, anon, authenticated;

-- Prepaid applies to the member's first non-exempt round whenever it
-- comes (fixes round-1 collector prepaid trapped forever).
create or replace function public.advance_to_next_round(p_group_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_group groups%rowtype; v_next_collector uuid; v_next_round int;
  v_active_count int; v_due date;
begin
  select * into v_group from groups where id = p_group_id;
  if not found then return; end if;
  select id, position into v_next_collector, v_next_round from group_members
   where group_id = p_group_id and status = 'active' and not waitlist
     and position > v_group.current_round
   order by position asc limit 1;
  if v_next_collector is null then
    update groups set cycle_status = 'complete', updated_at = now() where id = p_group_id;
    insert into group_logs (group_id, type, text)
    values (p_group_id, 'info', 'All rounds complete! Cycle finished successfully.');
    return;
  end if;
  select count(*) into v_active_count from group_members
   where group_id = p_group_id and status = 'active' and not waitlist;
  v_due := (current_date + public.susu_frequency_interval(v_group.frequency))::date;
  update groups set current_round = v_next_round, next_payout_date = v_due, updated_at = now()
   where id = p_group_id;
  insert into rounds (group_id, round_number, collector_id, due_date, total_pot)
  values (p_group_id, v_next_round, v_next_collector, v_due,
          v_group.amount * greatest(v_active_count - 1, 0))
  on conflict (group_id, round_number) do nothing;
  insert into round_contributions (round_id, member_id, amount_due, due_date, is_exempt)
  select r.id, gm.id, case when gm.id = v_next_collector then 0 else v_group.amount end,
         v_due, gm.id = v_next_collector
    from rounds r, group_members gm
   where r.group_id = p_group_id and r.round_number = v_next_round
     and gm.group_id = p_group_id and gm.status = 'active' and not gm.waitlist
  on conflict (round_id, member_id) do nothing;
  update round_contributions rc set
    amount_paid = least(rc.amount_due, gm.prepaid_balance),
    cash_paid = least(rc.amount_due, gm.prepaid_balance),
    paid_at = case when gm.prepaid_balance >= rc.amount_due and rc.amount_due > 0 then now() else rc.paid_at end
    from rounds r, group_members gm
   where rc.round_id = r.id and r.group_id = p_group_id and r.round_number = v_next_round
     and gm.id = rc.member_id and not rc.is_exempt and gm.prepaid_balance > 0;
  update group_members gm set prepaid_balance = greatest(0, gm.prepaid_balance - rc.cash_paid)
    from rounds r, round_contributions rc
   where r.group_id = p_group_id and r.round_number = v_next_round and rc.round_id = r.id
     and gm.id = rc.member_id and not rc.is_exempt;
end; $$;
revoke execute on function public.advance_to_next_round(uuid) from public, anon, authenticated;
