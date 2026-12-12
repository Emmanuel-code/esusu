-- Create rate_limits table for atomic, distributed rate limiting
create table if not exists rate_limits (
  key text primary key,
  count int not null default 1,
  reset_at timestamptz not null
);

-- Ensure RLS is active on it, but the service role will access it directly.
alter table rate_limits enable row level security;

-- Function to safely and atomically increment the rate limit count
create or replace function increment_rate_limit(p_key text, p_max int, p_window_ms bigint)
returns boolean
language plpgsql
security definer
as $$
declare
  v_count int;
  v_reset_at timestamptz;
  v_now timestamptz := now();
begin
  -- Clear expired items occasionally for cleanup (optional, done inline here for simplicity)
  delete from rate_limits where reset_at <= v_now;

  insert into rate_limits (key, count, reset_at)
  values (p_key, 1, v_now + (p_window_ms || ' milliseconds')::interval)
  on conflict (key) do update
  set 
    count = case when rate_limits.reset_at > v_now then rate_limits.count + 1 else 1 end,
    reset_at = case when rate_limits.reset_at > v_now then rate_limits.reset_at else v_now + (p_window_ms || ' milliseconds')::interval end
  returning count, reset_at into v_count, v_reset_at;

  return v_count <= p_max;
end;
$$;


-- ── RLS POLICIES ──────────────────────────────────────────

-- USERS Table
-- Users can only read their own data, or data of other members in their groups.
create policy "Users can view their own profile" 
on users for select using (auth.uid() = id);

create policy "Users can view members of their same groups"
on users for select using (
  exists (
    select 1 from group_members gm1
    join group_members gm2 on gm1.group_id = gm2.group_id
    where gm1.user_id = auth.uid() and gm2.user_id = users.id
  )
);

create policy "Users can update their own profile"
on users for update using (auth.uid() = id);


-- GROUPS Table
create policy "Users can view groups they belong to"
on groups for select using (
  exists (select 1 from group_members where group_id = groups.id and user_id = auth.uid())
);


-- GROUP MEMBERS Table
create policy "Users can view members of their groups"
on group_members for select using (
  exists (select 1 from group_members gm2 where gm2.group_id = group_members.group_id and gm2.user_id = auth.uid())
);


-- ROUNDS & ROUND CONTRIBUTIONS
create policy "Users can view rounds in their groups"
on rounds for select using (
  exists (select 1 from group_members where group_id = rounds.group_id and user_id = auth.uid())
);

create policy "Users can view contributions in their groups"
on round_contributions for select using (
  exists (
    select 1 from rounds r
    join group_members gm on r.group_id = gm.group_id
    where r.id = round_contributions.round_id and gm.user_id = auth.uid()
  )
);


-- TRANSACTIONS Table
create policy "Users can view their own transactions"
on transactions for select using (auth.uid() = user_id);


-- PAYMENT METHODS Table
create policy "Users can manage their own payment methods"
on payment_methods for all using (auth.uid() = user_id);


-- NOTIFICATIONS Table
create policy "Users can view and update their own notifications"
on notifications for all using (auth.uid() = user_id);


-- GROUP LOGS Table
create policy "Users can view logs for their groups"
on group_logs for select using (
  exists (select 1 from group_members where group_id = group_logs.group_id and user_id = auth.uid())
);

-- EARLY WITHDRAWALS Table
create policy "Users can view early withdrawals in their groups"
on early_withdrawals for select using (
  exists (
    select 1 from rounds r
    join group_members gm on r.group_id = gm.group_id
    where r.id = early_withdrawals.round_id and gm.user_id = auth.uid()
  )
);
