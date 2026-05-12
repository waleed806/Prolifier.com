-- Migration 057: Feed algorithm — impression tracking
-- Tracks which posts were shown to each user so the scoring
-- layer can apply a 0.7x penalty to recently-seen posts.

CREATE TABLE IF NOT EXISTS feed_impressions (
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  post_id     uuid        NOT NULL REFERENCES posts(id)      ON DELETE CASCADE,
  shown_at    timestamptz NOT NULL DEFAULT now(),
  dwell_ms    integer,                -- future: dwell time in ms
  interacted  boolean     NOT NULL DEFAULT false, -- future: liked/saved/commented
  PRIMARY KEY (user_id, post_id)
);

-- Efficient lookup: all impressions for a user within a time window
CREATE INDEX IF NOT EXISTS feed_impressions_user_shown_idx
  ON feed_impressions(user_id, shown_at DESC);

-- RLS: users can only read/write their own rows
ALTER TABLE feed_impressions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own impressions"
  ON feed_impressions
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
