-- Migration 051: Secure server-side function to detect auth provider by email.
-- Called only by the backend service role. Never exposed to anon/authenticated clients.

create or replace function public.get_user_provider_by_email(p_email text)
returns text
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid;
  v_providers text[];
begin
  -- Look up user by email (case-insensitive)
  select id into v_user_id
  from auth.users
  where lower(email) = lower(p_email)
  limit 1;

  if v_user_id is null then
    return 'unknown';
  end if;

  -- Collect all identity providers for this user
  select array_agg(provider) into v_providers
  from auth.identities
  where user_id = v_user_id;

  if v_providers is null or array_length(v_providers, 1) = 0 then
    return 'unknown';
  end if;

  -- Both google + email linked → allow all methods
  if ('google' = any(v_providers)) and ('email' = any(v_providers)) then
    return 'linked';
  end if;

  if 'google' = any(v_providers) then
    return 'google';
  end if;

  if 'email' = any(v_providers) then
    return 'email';
  end if;

  return 'unknown';
end;
$$;

-- Revoke from all roles, then grant exclusively to service_role (backend only)
revoke execute on function public.get_user_provider_by_email(text) from public, anon, authenticated;
grant  execute on function public.get_user_provider_by_email(text) to service_role;
