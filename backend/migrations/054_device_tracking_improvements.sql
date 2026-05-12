-- Migration 054: Device tracking improvements
--
-- Adds:
--   user_devices.device_name    — human-readable label (default: browser + os)
--   user_devices.last_ip_address — most recent IP from this device (no geo lookup)
--   user_devices.is_trusted      — reserved for future trusted-device flows
--   login_history.ip_address     — IP at the moment of each login event
--
-- Run this in the Supabase SQL Editor.

ALTER TABLE user_devices
  ADD COLUMN IF NOT EXISTS device_name     TEXT,
  ADD COLUMN IF NOT EXISTS last_ip_address TEXT,
  ADD COLUMN IF NOT EXISTS is_trusted      BOOLEAN NOT NULL DEFAULT FALSE;

-- Backfill device_name for existing rows
UPDATE user_devices
  SET device_name = browser || ' on ' || os
  WHERE device_name IS NULL;

ALTER TABLE login_history
  ADD COLUMN IF NOT EXISTS ip_address TEXT;
