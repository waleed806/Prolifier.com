-- Migration 053: Public-schema RPC to delete a Google identity from auth.identities
--
-- We cannot CREATE triggers/functions in the auth schema from SQL Editor (42501).
-- However, we CAN create functions in the public schema, and with SECURITY DEFINER
-- the function runs as its owner (postgres = superuser) which CAN access auth.identities.
--
-- The backend calls this via supabaseAdmin.rpc() with the service_role key.
-- REVOKE on PUBLIC + GRANT to service_role ensures no user can call it directly.
--
-- Run this in the Supabase SQL Editor.

CREATE OR REPLACE FUNCTION public.remove_google_identity_for_user(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public
AS $$
BEGIN
  DELETE FROM auth.identities
  WHERE user_id = p_user_id
    AND provider = 'google';
END;
$$;

-- Lock it down: only the service_role (backend) can invoke this, not anon/authenticated users
REVOKE ALL ON FUNCTION public.remove_google_identity_for_user(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_google_identity_for_user(uuid) TO service_role;
