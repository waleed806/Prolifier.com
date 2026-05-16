-- Migration 065 — Admin removal flag for direct messages
alter table public.messages
  add column if not exists removed_by_admin boolean not null default false;
