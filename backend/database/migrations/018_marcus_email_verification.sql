-- FSDP-89 (Verify my email at sign-up). Run AFTER 017_marcus_account_tokens.sql,
-- which created the account_tokens table these links are stored in.
--
-- Adds one column to users. Everyone who already has an account (and anyone
-- added later by a seed script or by an admin) counts as confirmed, because
-- the column defaults to the time the row was created. Only students who sign
-- up themselves start unconfirmed: the sign-up code sets it to NULL.
-- No existing data is changed apart from filling this new column.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ DEFAULT NOW();