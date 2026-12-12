-- Add platform_fee_percent to groups table
alter table groups add column if not exists platform_fee_percent numeric(4,2) not null default 2.0;

-- Create platform_revenue table to track earnings
create table if not exists platform_revenue (
  id             uuid primary key default uuid_generate_v4(),
  type           text not null check (type in ('commission', 'premium', 'late_fee')),
  amount         numeric(12,2) not null,
  currency       text not null default 'GHS',
  source_user_id uuid references users(id),
  source_group_id uuid references groups(id),
  source_tx_id    uuid references transactions(id),
  metadata       jsonb default '{}',
  created_at     timestamptz not null default now()
);

-- Enable RLS
alter table platform_revenue enable row level security;

-- Admin can view all revenue
create policy "Admins can view all platform revenue"
on platform_revenue for select using (
  exists (select 1 from users where id = auth.uid() and is_admin = true)
);
