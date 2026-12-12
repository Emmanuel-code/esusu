-- Add is_admin to users table
alter table users add column if not exists is_admin boolean not null default false;

-- Add id_document_url if missing (already exists in 001_schema but let's be safe)
-- alter table users add column if not exists id_document_url text;

-- Create storage bucket for ID cards
insert into storage.buckets (id, name, public) values ('id-cards', 'id-cards', false) on conflict do nothing;

-- Enable RLS for the new bucket (restrict to authenticated uploads, admin reads)
-- Storage policies are complex to do in SQL migrations for some setups, 
-- but we can assume the service role will handle the admin reads.
