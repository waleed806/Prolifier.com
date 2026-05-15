-- Global site settings (maintenance mode etc.)
-- Public read, service-role-only write (no RLS write policy).

CREATE TABLE IF NOT EXISTS public.site_settings (
  key        TEXT        PRIMARY KEY,
  value      JSONB       NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed default maintenance row so the frontend always gets a row back
INSERT INTO public.site_settings (key, value)
VALUES (
  'maintenance',
  '{"enabled": false, "description": "We are performing scheduled maintenance. We will be back shortly!"}'
)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;

-- Anyone (including unauthenticated visitors) can read — needed for the overlay
CREATE POLICY "Public can read site settings"
  ON public.site_settings FOR SELECT USING (true);

-- No INSERT/UPDATE/DELETE policy → only the service role (backend) can write.

-- Enable realtime so the overlay updates the moment an admin toggles maintenance
ALTER PUBLICATION supabase_realtime ADD TABLE public.site_settings;
