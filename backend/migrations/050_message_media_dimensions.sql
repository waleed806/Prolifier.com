-- Store original media dimensions so clients can lock container size before download
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS media_width  INT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS media_height INT DEFAULT NULL;

-- Same for group_messages
ALTER TABLE group_messages
  ADD COLUMN IF NOT EXISTS media_width  INT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS media_height INT DEFAULT NULL;
