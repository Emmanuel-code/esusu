-- Monetization: early-withdrawal fee floor 1%, late-fee pot credit.
-- Rules version 3 (fee pass-through, early-withdrawal floor, late split).
update groups set early_withdrawal_fee_percent = 1
  where early_withdrawal_fee_percent < 1;
alter table groups alter column early_withdrawal_fee_percent set default 1;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'groups_early_withdrawal_fee_floor') then
    alter table groups add constraint groups_early_withdrawal_fee_floor
      check (early_withdrawal_fee_percent >= 1 and early_withdrawal_fee_percent <= 10);
  end if;
end $$;
-- 50% of each late fee belongs to the pot; tracked per round so the
-- collector actually receives it at payout / early withdrawal.
alter table rounds add column if not exists late_fee_pot_credit numeric(12,2) not null default 0;
