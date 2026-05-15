-- Migration 064 — Store suspension reason on profiles
-- So suspended users can see the reason without needing an API 403 response

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS suspension_reason text;
