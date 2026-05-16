-- Migration 067 — Store specific resolution action on reports
-- Tracks what the admin actually did: banned, suspended, content_removed, dismissed
alter table public.reports
  add column if not exists resolution_action text;
