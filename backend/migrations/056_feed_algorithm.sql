-- Migration 056: Feed algorithm support tables

-- feed_seen_posts: tracks which posts a user has seen (visible ≥2s) and how many times
create table if not exists public.feed_seen_posts (
  user_id       uuid not null references auth.users(id) on delete cascade,
  post_id       uuid not null references public.posts(id) on delete cascade,
  seen_count    integer not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  primary key (user_id, post_id)
);

alter table public.feed_seen_posts enable row level security;
create policy "owner" on public.feed_seen_posts using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index if not exists idx_feed_seen_user on public.feed_seen_posts(user_id);

-- user_affinity: interaction-based personalization signals (click profile, comment, message)
create table if not exists public.user_affinity (
  user_id        uuid not null references auth.users(id) on delete cascade,
  target_user_id uuid not null references auth.users(id) on delete cascade,
  score          real not null default 0,
  updated_at     timestamptz not null default now(),
  primary key (user_id, target_user_id)
);

alter table public.user_affinity enable row level security;
create policy "owner" on public.user_affinity using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index if not exists idx_user_affinity_user on public.user_affinity(user_id);

-- upsert_feed_seen: atomically increments seen_count for a batch of post IDs
create or replace function public.upsert_feed_seen(p_user_id uuid, p_post_ids uuid[])
returns void language plpgsql security definer as $$
begin
  insert into public.feed_seen_posts(user_id, post_id, seen_count, first_seen_at, last_seen_at)
  select p_user_id, unnest(p_post_ids), 1, now(), now()
  on conflict (user_id, post_id) do update
    set seen_count   = feed_seen_posts.seen_count + 1,
        last_seen_at = now();
end;
$$;

-- upsert_user_affinity: increments affinity score toward a target user, capped at 5.0
create or replace function public.upsert_user_affinity(p_user_id uuid, p_target_id uuid, p_delta real)
returns void language plpgsql security definer as $$
begin
  insert into public.user_affinity(user_id, target_user_id, score, updated_at)
  values (p_user_id, p_target_id, least(p_delta, 5.0), now())
  on conflict (user_id, target_user_id) do update
    set score      = least(user_affinity.score + p_delta, 5.0),
        updated_at = now();
end;
$$;

-- Cover index for the pool query: posts ordered by created_at descending
create index if not exists idx_posts_created_desc on public.posts(created_at desc);
-- Author lookup in pool scoring
create index if not exists idx_posts_user_id on public.posts(user_id);
-- group_members lookup by user or group
create index if not exists idx_group_members_user on public.group_members(user_id);
create index if not exists idx_group_members_group on public.group_members(group_id);
-- saved_posts count per post
create index if not exists idx_saved_posts_post on public.saved_posts(post_id);
-- connections lookup by either side
create index if not exists idx_connections_requester on public.connections(requester_id) where status = 'accepted';
create index if not exists idx_connections_receiver  on public.connections(receiver_id)  where status = 'accepted';
