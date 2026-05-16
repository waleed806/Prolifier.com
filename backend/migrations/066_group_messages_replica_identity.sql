-- Migration 066 — Enable REPLICA IDENTITY FULL on group_messages
-- Required for Supabase Realtime UPDATE events to include the full row payload.
-- Without this, admin message removal (removed_by_admin = true) does not
-- propagate via Realtime to other users in the group.
ALTER TABLE public.group_messages REPLICA IDENTITY FULL;
