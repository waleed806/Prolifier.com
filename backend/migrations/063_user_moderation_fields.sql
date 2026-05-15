-- Migration 063 — User moderation fields
-- Adds verified, messaging_muted, suspended_until to profiles
-- Fixes account_status constraint to allow 'suspended'

-- Fix constraint to allow 'suspended' status
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_account_status_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_account_status_check
    CHECK (account_status IN ('active', 'suspended', 'banned'));

-- New columns
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS verified          boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS messaging_muted   boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS suspended_until   timestamptz;

-- Indexes for admin queries
CREATE INDEX IF NOT EXISTS profiles_account_status_idx ON public.profiles (account_status);
CREATE INDEX IF NOT EXISTS profiles_verified_idx        ON public.profiles (verified);
