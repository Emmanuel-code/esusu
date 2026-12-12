-- ── Function to handle new user signup ──────────────────────
-- This function automatically creates a profile in public.users
-- when a user signs up via Supabase Auth (Email, Google, Phone).

create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.users (id, phone, email, name, avatar_url, country_code, trust_score)
  values (
    new.id,
    new.raw_user_meta_data->>'phone',
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    new.raw_user_meta_data->>'avatar_url',
    coalesce(new.raw_user_meta_data->>'countryCode', '+233'),
    80
  )
  on conflict (id) do nothing;
  return new;
end;
$$ language plpgsql security definer;

-- ── Trigger to fire on auth user creation ───────────────────
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();
