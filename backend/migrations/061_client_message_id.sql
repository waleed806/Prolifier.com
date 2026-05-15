-- Add client_message_id for DB-level deduplication of DMs and group messages.
-- Partial unique index so NULL rows (old messages without a client ID) never conflict.

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS client_message_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS messages_client_message_id_key
  ON public.messages (client_message_id)
  WHERE client_message_id IS NOT NULL;

ALTER TABLE public.group_messages
  ADD COLUMN IF NOT EXISTS client_message_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS group_messages_client_message_id_key
  ON public.group_messages (client_message_id)
  WHERE client_message_id IS NOT NULL;
