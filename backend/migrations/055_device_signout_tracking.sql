-- Migration 055: Track device sign-out state
-- Run this in Supabase SQL Editor

ALTER TABLE user_devices
  ADD COLUMN IF NOT EXISTS signed_out      BOOLEAN       NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS last_logout_at  TIMESTAMPTZ;
