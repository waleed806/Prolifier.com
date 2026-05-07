-- Migration 052: Block Google OAuth for email/password accounts (server-side)
--
-- Prevents Google OAuth from being linked to accounts that already have an
-- email/password identity. Without this trigger, Supabase creates the Google
-- identity and issues a full session before any client-side code can run.
--
-- Run this in the Supabase SQL Editor (requires superuser / postgres role).

CREATE OR REPLACE FUNCTION auth.block_google_for_email_accounts()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public
AS $$
BEGIN
  -- Only gate new Google identities
  IF NEW.provider = 'google' THEN
    IF EXISTS (
      SELECT 1 FROM auth.identities
      WHERE user_id = NEW.user_id
        AND provider = 'email'
    ) THEN
      -- The error code is surfaced in the OAuth redirect hash as error_description
      RAISE EXCEPTION 'email_provider_exists'
        USING HINT = 'This email is registered with email/password. Please sign in with your password.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_google_for_email ON auth.identities;
CREATE TRIGGER trg_block_google_for_email
  BEFORE INSERT ON auth.identities
  FOR EACH ROW
  EXECUTE FUNCTION auth.block_google_for_email_accounts();
