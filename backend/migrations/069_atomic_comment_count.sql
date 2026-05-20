-- Migration 069 — Atomic comment count helpers
-- Replaces read-then-write pattern which has a race condition under concurrent requests.

create or replace function increment_comment_count(p_post_id uuid)
returns void language sql security definer as $$
  update public.posts set comment_count = comment_count + 1 where id = p_post_id;
$$;

create or replace function decrement_comment_count(p_post_id uuid)
returns void language sql security definer as $$
  update public.posts set comment_count = greatest(0, comment_count - 1) where id = p_post_id;
$$;
