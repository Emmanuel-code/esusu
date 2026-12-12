-- 007: security hardening, trust-score formula, frequency due dates.
-- Additive / idempotent where practical. API routes use the service
-- role (bypasses RLS); these policies govern direct anon/authenticated
-- (anon key) access, which must never be able to escalate privileges.

-- ── Users: block privileged-column self-escalation ─────────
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

drop trigger if exists users_prevent_privileged_update on users;
create trigger users_prevent_privileged_update
  before update on users
  for each row execute procedure public.prevent_privileged_user_update();

drop policy if exists "Users can update their own profile" on users;
create policy "Users can update their own profile"
  on users for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- ── Notifications: select + mark-read only ─────────────────
drop policy if exists "Users can view and update their own notifications" on notifications;
drop policy if exists "Users can view their own notifications" on notifications;
drop policy if exists "Users can update their own notifications" on notifications;
create policy "Users can view their own notifications"
  on notifications for select using (auth.uid() = user_id);
create policy "Users can update their own notifications"
  on notifications for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create or replace function public.notifications_read_only_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_user in ('anon', 'authenticated') then
    if new.user_id is distinct from old.user_id
       or new.type is distinct from old.type
       or new.title is distinct from old.title
       or new.body is distinct from old.body
       or new.action_url is distinct from old.action_url then
      raise exception 'Only the read flag can be changed directly';
    end if;
  end if;
  return new;
end; $$;

drop trigger if exists notifications_read_only_guard on notifications;
create trigger notifications_read_only_guard
  before update on notifications
  for each row execute procedure public.notifications_read_only_guard();

-- ── No anon/authenticated access to internal tables ────────
alter table rate_limits enable row level security;
alter table otp_tokens enable row level security;
alter table platform_revenue enable row level security;
alter table group_invites enable row level security;
drop policy if exists "Admins can view all platform revenue" on platform_revenue;
revoke all on rate_limits, otp_tokens, platform_revenue, group_invites from anon, authenticated;

-- ── Security-definer functions: service role only ──────────
revoke execute on function public.recalculate_trust_score(uuid) from public, anon, authenticated;
revoke execute on function public.maybe_start_group(uuid) from public, anon, authenticated;
revoke execute on function public.advance_to_next_round(uuid) from public, anon, authenticated;
revoke execute on function public.increment_rate_limit(text, int, bigint) from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.prevent_privileged_user_update() from public, anon, authenticated;
revoke execute on function public.notifications_read_only_guard() from public, anon, authenticated;

-- ── Check constraints (NOT VALID: enforced on new writes,
--    legacy rows cannot break the migration) ────────────────
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'groups_amount_bounds') then
    alter table groups add constraint groups_amount_bounds
      check (amount > 0 and amount <= 100000) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'groups_members_bounds') then
    alter table groups add constraint groups_members_bounds
      check (max_members between 2 and 50) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'groups_fees_nonnegative') then
    alter table groups add constraint groups_fees_nonnegative
      check (collateral >= 0 and late_fee >= 0 and grace_days between 0 and 30) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'transactions_amount_positive') then
    alter table transactions add constraint transactions_amount_positive
      check (amount > 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contributions_amounts_sane') then
    alter table round_contributions add constraint contributions_amounts_sane
      check (amount_due >= 0 and amount_paid >= 0 and amount_paid <= amount_due and late_fee_applied >= 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'early_withdrawals_amount_positive') then
    alter table early_withdrawals add constraint early_withdrawals_amount_positive
      check (amount > 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'platform_revenue_amount_nonnegative') then
    alter table platform_revenue add constraint platform_revenue_amount_nonnegative
      check (amount >= 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'group_members_debt_nonnegative') then
    alter table group_members add constraint group_members_debt_nonnegative
      check (debt >= 0) not valid;
  end if;
end $$;

-- ── Unique guards (skip with a notice if legacy dupes exist) ─
do $$
begin
  begin
    create unique index if not exists group_members_active_position_uidx
      on group_members (group_id, position)
      where status = 'active' and waitlist = false;
  exception when unique_violation then
    raise notice 'group_members_active_position_uidx skipped: duplicate active positions exist';
  end;
  begin
    create unique index if not exists transactions_one_live_payout_per_round_uidx
      on transactions (round_id)
      where type = 'payout' and status in ('pending', 'processing', 'success');
  exception when unique_violation then
    raise notice 'transactions_one_live_payout_per_round_uidx skipped: duplicate live payouts exist';
  end;
end $$;

-- ── Trust score: base 50 + ≤30 on-time + ≤15 rounds + ≤5 streak
--    − 20/forfeit, clamped 0–100 (a perfect record reaches 100) ─
create or replace function public.recalculate_trust_score(p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_on_time int; v_total int; v_rounds int; v_forfeits int; v_streak int; v_score int;
begin
  select on_time_payments, total_payments, rounds_completed, streak
    into v_on_time, v_total, v_rounds, v_streak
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
  v_score := v_score - (v_forfeits * 20);
  v_score := greatest(0, least(100, v_score));
  update users set trust_score = v_score, updated_at = now() where id = p_user_id;
end; $$;
revoke execute on function public.recalculate_trust_score(uuid) from public, anon, authenticated;

-- ── Frequency-aware due dates; pot = amount × (members − 1) ─
create or replace function public.susu_frequency_interval(p_frequency text)
returns interval language sql immutable as $$
  select case p_frequency
    when 'daily' then interval '1 day'
    when 'weekly' then interval '7 days'
    when 'biweekly' then interval '14 days'
    else interval '1 month'
  end;
$$;
revoke execute on function public.susu_frequency_interval(text) from public, anon, authenticated;

create or replace function public.maybe_start_group(p_group_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_group groups%rowtype;
  v_active_count int;
  v_ready_count int;
  v_collector uuid;
  v_collector_position int;
  v_due date;
begin
  select * into v_group from groups where id = p_group_id and cycle_status = 'filling';
  if not found then return; end if;

  select count(*) into v_active_count from group_members
   where group_id = p_group_id and status = 'active' and not waitlist;
  -- Collateral of 0 counts as satisfied even if the flag was never set.
  select count(*) into v_ready_count from group_members
   where group_id = p_group_id and status = 'active' and not waitlist
     and (collateral_paid or v_group.collateral = 0);
  if v_active_count < v_group.max_members or v_ready_count < v_group.max_members then
    return;
  end if;

  select id, position into v_collector, v_collector_position from group_members
   where group_id = p_group_id and status = 'active' and not waitlist
   order by position asc limit 1;
  if v_collector is null then return; end if;

  v_due := (current_date + public.susu_frequency_interval(v_group.frequency))::date;
  update groups set cycle_status = 'active', current_round = v_collector_position,
    start_date = current_date, next_payout_date = v_due, updated_at = now()
   where id = p_group_id;

  insert into rounds (group_id, round_number, collector_id, due_date, total_pot)
  values (p_group_id, v_collector_position, v_collector, v_due,
          v_group.amount * greatest(v_active_count - 1, 0))
  on conflict (group_id, round_number) do nothing;

  insert into round_contributions (round_id, member_id, amount_due, due_date, is_exempt)
  select r.id, gm.id, case when gm.id = v_collector then 0 else v_group.amount end,
         v_due, gm.id = v_collector
    from rounds r, group_members gm
   where r.group_id = p_group_id and r.round_number = v_collector_position
     and gm.group_id = p_group_id and gm.status = 'active' and not gm.waitlist
  on conflict (round_id, member_id) do nothing;

  insert into group_logs (group_id, user_id, type, text)
  values (p_group_id, null, 'start', 'Group filled and ready! Cycle auto-started. Round 1 begins now.');
end; $$;
revoke execute on function public.maybe_start_group(uuid) from public, anon, authenticated;

create or replace function public.advance_to_next_round(p_group_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_group groups%rowtype;
  v_next_collector uuid;
  v_next_round int;
  v_active_count int;
  v_due date;
begin
  select * into v_group from groups where id = p_group_id;
  if not found then return; end if;

  -- Next collector is the next active member after the current
  -- position; exited/forfeited positions are skipped.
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
end; $$;
revoke execute on function public.advance_to_next_round(uuid) from public, anon, authenticated;

-- ── Storage: ID documents private, avatars public ──────────
insert into storage.buckets (id, name, public) values ('id-cards', 'id-cards', false)
  on conflict (id) do update set public = false;
insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true)
  on conflict (id) do nothing;
update storage.buckets set public = false where id = 'kyc-docs';
