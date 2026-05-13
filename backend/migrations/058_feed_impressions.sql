-- Migration 058: Feed impressions — tracks posts shown to each user
-- Used by the two-layer feed for the seen-post penalty in Layer 2 ranking.

CREATE TABLE IF NOT EXISTS feed_impressions (
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  post_id     uuid        NOT NULL REFERENCES posts(id)      ON DELETE CASCADE,
  shown_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, post_id)
);

CREATE INDEX IF NOT EXISTS feed_impressions_user_shown_idx
  ON feed_impressions(user_id, shown_at DESC);

ALTER TABLE feed_impressions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own impressions"
  ON feed_impressions
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
