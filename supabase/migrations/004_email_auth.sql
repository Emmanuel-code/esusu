-- Add email column to users
ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT UNIQUE;

-- Make phone nullable (required for email-only signup)
ALTER TABLE users ALTER COLUMN phone DROP NOT NULL;

-- Update the increment_rate_limit function if needed (it uses client_ip or identifier)
-- No changes needed to rate limiting as it relies on RPC params.

-- Add a check constraint to ensure users have at least an email or a phone
ALTER TABLE users ADD CONSTRAINT user_has_identifier CHECK (email IS NOT NULL OR phone IS NOT NULL);
