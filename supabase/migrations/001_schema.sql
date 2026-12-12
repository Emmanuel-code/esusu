-- Enable UUID extension
create extension if not exists "uuid-ossp";

-- ── Users ─────────────────────────────────────────────────
create table users (
  id                  uuid primary key default uuid_generate_v4(),
  phone               text not null unique,
  country_code        text not null default '+233',
  name                text,
  avatar_url          text,
  is_premium          boolean not null default false,
  premium_plan        text check (premium_plan in ('monthly','yearly')),
  premium_expires_at  timestamptz,
  verification_status text not null default 'unverified' check (verification_status in ('unverified','pending','verified','rejected')),
  id_document_type    text,
  id_document_url     text,
  smile_reference     text,
  trust_score         int not null default 80 check (trust_score between 0 and 100),
  total_contributed   numeric(12,2) not null default 0,
  total_collected     numeric(12,2) not null default 0,
  on_time_payments    int not null default 0,
  total_payments      int not null default 0,
  rounds_completed    int not null default 0,
  streak              int not null default 0,
  last_seen_at        timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- ── OTP tokens ────────────────────────────────────────────
create table otp_tokens (
  id          uuid primary key default uuid_generate_v4(),
  phone       text not null,
  token_hash  text not null,
  used        boolean not null default false,
  attempts    int not null default 0,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);
create index otp_tokens_phone_idx on otp_tokens(phone);

-- ── Groups ────────────────────────────────────────────────
create table groups (
  id               uuid primary key default uuid_generate_v4(),
  name             text not null,
  emoji            text not null default '🌍',
  created_by       uuid not null references users(id),
  frequency        text not null check (frequency in ('daily','weekly','biweekly','monthly')),
  amount           numeric(12,2) not null,
  max_members      int not null,
  collateral       numeric(12,2) not null default 0,
  late_fee         numeric(12,2) not null default 0,
  grace_days       int not null default 5,
  cycle_status     text not null default 'filling' check (cycle_status in ('filling','active','complete','paused')),
  current_round    int not null default 0,
  start_date       date,
  next_payout_date date,
  invite_code      text not null unique default upper(substring(md5(random()::text),1,8)),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ── Group invites (pending — user not yet signed up) ─────
create table group_invites (
  id           uuid primary key default uuid_generate_v4(),
  group_id     uuid not null references groups(id) on delete cascade,
  invited_by   uuid not null references users(id),
  phone        text,
  name         text,
  is_premium   boolean not null default false,
  as_waitlist  boolean not null default false,
  claimed      boolean not null default false,
  created_at   timestamptz not null default now()
);

-- ── Group members ─────────────────────────────────────────
create table group_members (
  id              uuid primary key default uuid_generate_v4(),
  group_id        uuid not null references groups(id) on delete cascade,
  user_id         uuid not null references users(id),
  position        int not null,
  status          text not null default 'active' check (status in ('active','forfeit','exited','waitlist','suspended')),
  is_premium      boolean not null default false,
  has_collected   boolean not null default false,
  collateral_paid boolean not null default false,
  waitlist        boolean not null default false,
  debt            numeric(12,2) not null default 0,
  joined_at       timestamptz not null default now(),
  exited_at       timestamptz,
  exit_reason     text,
  unique(group_id, user_id)
);
create index gm_group_idx on group_members(group_id);
create index gm_user_idx  on group_members(user_id);

-- ── Rounds ────────────────────────────────────────────────
create table rounds (
  id              uuid primary key default uuid_generate_v4(),
  group_id        uuid not null references groups(id) on delete cascade,
  round_number    int not null,
  collector_id    uuid not null references group_members(id),
  due_date        date not null,
  payout_date     date,
  status          text not null default 'open' check (status in ('open','paid_out','skipped')),
  total_pot       numeric(12,2) not null default 0,
  total_collected numeric(12,2) not null default 0,
  created_at      timestamptz not null default now(),
  unique(group_id, round_number)
);

-- ── Round contributions ───────────────────────────────────
create table round_contributions (
  id               uuid primary key default uuid_generate_v4(),
  round_id         uuid not null references rounds(id) on delete cascade,
  member_id        uuid not null references group_members(id),
  amount_due       numeric(12,2) not null,
  amount_paid      numeric(12,2) not null default 0,
  is_exempt        boolean not null default false,
  late_fee_applied numeric(12,2) not null default 0,
  due_date         date not null,
  paid_at          timestamptz,
  unique(round_id, member_id)
);

-- ── Transactions ──────────────────────────────────────────
create table transactions (
  id                   uuid primary key default uuid_generate_v4(),
  user_id              uuid not null references users(id),
  group_id             uuid references groups(id),
  round_id             uuid references rounds(id),
  contribution_id      uuid references round_contributions(id),
  type                 text not null check (type in ('contribution','withdrawal','collateral','late_fee','refund','payout','premium')),
  status               text not null default 'pending' check (status in ('pending','processing','success','failed','refunded')),
  amount               numeric(12,2) not null,
  currency             text not null default 'GHS',
  provider             text,
  provider_reference   text unique,
  provider_tx_id       text,
  description          text,
  note                 text,
  metadata             jsonb not null default '{}',
  initiated_at         timestamptz not null default now(),
  confirmed_at         timestamptz,
  failed_at            timestamptz
);
create index tx_user_idx  on transactions(user_id);
create index tx_group_idx on transactions(group_id);
create index tx_ref_idx   on transactions(provider_reference);

-- ── Early withdrawals ─────────────────────────────────────
create table early_withdrawals (
  id             uuid primary key default uuid_generate_v4(),
  round_id       uuid not null references rounds(id),
  member_id      uuid not null references group_members(id),
  transaction_id uuid not null references transactions(id) unique,
  amount         numeric(12,2) not null,
  note           text,
  withdrawn_at   timestamptz not null default now()
);

-- ── Payment methods ───────────────────────────────────────
create table payment_methods (
  id                          uuid primary key default uuid_generate_v4(),
  user_id                     uuid not null references users(id),
  type                        text not null check (type in ('momo','bank')),
  provider                    text not null,
  number                      text not null,
  label                       text not null,
  is_default                  boolean not null default false,
  paystack_authorization_code text,
  created_at                  timestamptz not null default now()
);

-- ── Notifications ─────────────────────────────────────────
create table notifications (
  id         uuid primary key default uuid_generate_v4(),
  user_id    uuid not null references users(id),
  type       text not null check (type in ('reminder','payout','ai','system','forfeit','payment')),
  title      text not null,
  body       text not null,
  read       boolean not null default false,
  action_url text,
  created_at timestamptz not null default now()
);
create index notif_user_idx on notifications(user_id);

-- ── Group logs ────────────────────────────────────────────
create table group_logs (
  id         uuid primary key default uuid_generate_v4(),
  group_id   uuid not null references groups(id) on delete cascade,
  user_id    uuid references users(id),
  type       text not null,
  text       text not null,
  created_at timestamptz not null default now()
);
create index gl_group_idx on group_logs(group_id);

-- ── RLS policies ─────────────────────────────────────────
alter table users             enable row level security;
alter table groups            enable row level security;
alter table group_members     enable row level security;
alter table rounds            enable row level security;
alter table round_contributions enable row level security;
alter table transactions      enable row level security;
alter table early_withdrawals enable row level security;
alter table payment_methods   enable row level security;
alter table notifications     enable row level security;
alter table group_logs        enable row level security;
alter table otp_tokens        enable row level security;
alter table group_invites     enable row level security;

-- Service role bypasses all RLS (API routes use service role)
-- Anon key has no access

-- ── Stored procedures ─────────────────────────────────────
create or replace function recalculate_trust_score(p_user_id uuid) returns void language plpgsql security definer as $$
declare v_on_time int; v_total int; v_rounds int; v_forfeits int; v_streak int; v_score int;
begin
  select on_time_payments, total_payments, rounds_completed, streak into v_on_time, v_total, v_rounds, v_streak
  from users where id = p_user_id;
  select count(*) into v_forfeits from group_members where user_id = p_user_id and status = 'forfeit';
  v_score := 50;
  if v_total > 0 then v_score := v_score + round((v_on_time::numeric / v_total) * 30); end if;
  v_score := v_score + least(v_rounds * 2, 15);
  v_score := v_score - (v_forfeits * 20);
  v_score := greatest(0, least(100, v_score));
  update users set trust_score = v_score, updated_at = now() where id = p_user_id;
end; $$;

create or replace function maybe_start_group(p_group_id uuid) returns void language plpgsql security definer as $$
declare v_active_count int; v_collateral_count int; v_max_members int; v_round_date date;
begin
  select max_members into v_max_members from groups where id = p_group_id and cycle_status = 'filling';
  if v_max_members is null then return; end if;
  select count(*) into v_active_count from group_members where group_id = p_group_id and status = 'active' and not waitlist;
  select count(*) into v_collateral_count from group_members where group_id = p_group_id and status = 'active' and not waitlist and collateral_paid = true;
  if v_active_count >= v_max_members and v_collateral_count >= v_max_members then
    v_round_date := current_date + interval '7 days';
    update groups set cycle_status = 'active', current_round = 1, start_date = current_date, next_payout_date = v_round_date, updated_at = now() where id = p_group_id;
    -- Create round 1
    insert into rounds (group_id, round_number, collector_id, due_date, total_pot)
    select p_group_id, 1, gm.id, v_round_date, g.amount * v_active_count
    from group_members gm, groups g where gm.group_id = p_group_id and gm.position = 1 and g.id = p_group_id;
    -- Create contributions for all members
    insert into round_contributions (round_id, member_id, amount_due, due_date, is_exempt)
    select r.id, gm.id, case when gm.position = 1 then 0 else g.amount end, v_round_date, gm.position = 1
    from rounds r, group_members gm, groups g
    where r.group_id = p_group_id and r.round_number = 1 and gm.group_id = p_group_id and gm.status = 'active' and not gm.waitlist and g.id = p_group_id;
    -- Log
    insert into group_logs (group_id, user_id, type, text)
    values (p_group_id, null, 'start', 'Group filled and ready! Cycle auto-started. Round 1 begins now.');
  end if;
end; $$;

create or replace function advance_to_next_round(p_group_id uuid) returns void language plpgsql security definer as $$
declare v_current_round int; v_max_members int; v_next_collector uuid; v_next_round int; v_due date;
begin
  select current_round, max_members into v_current_round, v_max_members from groups where id = p_group_id;
  if v_current_round >= v_max_members then
    update groups set cycle_status = 'complete', updated_at = now() where id = p_group_id;
    insert into group_logs (group_id, type, text) values (p_group_id, 'info', 'All rounds complete! Cycle finished successfully.');
    return;
  end if;
  v_next_round := v_current_round + 1;
  v_due := current_date + interval '30 days';
  select id into v_next_collector from group_members where group_id = p_group_id and position = v_next_round and status = 'active' limit 1;
  if v_next_collector is null then return; end if;
  update groups set current_round = v_next_round, next_payout_date = v_due, updated_at = now() where id = p_group_id;
  insert into rounds (group_id, round_number, collector_id, due_date, total_pot)
  select p_group_id, v_next_round, v_next_collector, v_due, g.amount * (select count(*) from group_members where group_id = p_group_id and status = 'active' and not waitlist)
  from groups g where g.id = p_group_id;
  insert into round_contributions (round_id, member_id, amount_due, due_date, is_exempt)
  select r.id, gm.id, case when gm.id = v_next_collector then 0 else g.amount end, v_due, gm.id = v_next_collector
  from rounds r, group_members gm, groups g
  where r.group_id = p_group_id and r.round_number = v_next_round and gm.group_id = p_group_id and gm.status = 'active' and not gm.waitlist and g.id = p_group_id;
end; $$;

-- ── Storage bucket ────────────────────────────────────────
insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true) on conflict do nothing;
