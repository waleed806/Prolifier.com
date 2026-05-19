-- Slugify helper: converts text to lowercase-hyphenated URL slug
CREATE OR REPLACE FUNCTION slugify(v text) RETURNS text AS $$
BEGIN
  RETURN lower(
    regexp_replace(
      regexp_replace(
        regexp_replace(trim(v), '[^a-zA-Z0-9\s-]', '', 'g'),
        '\s+', '-', 'g'
      ),
      '-{2,}', '-', 'g'
    )
  );
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Returns a slug that is unique within the groups table
CREATE OR REPLACE FUNCTION unique_group_slug(base_slug text, exclude_id uuid DEFAULT NULL) RETURNS text AS $$
DECLARE
  candidate text := base_slug;
  suffix int := 0;
BEGIN
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM groups
      WHERE slug = candidate
        AND (exclude_id IS NULL OR id <> exclude_id)
    ) THEN
      RETURN candidate;
    END IF;
    suffix := suffix + 1;
    candidate := base_slug || '-' || suffix;
  END LOOP;
END;
$$ LANGUAGE plpgsql;

-- Add slug column (nullable first so we can populate existing rows)
ALTER TABLE groups ADD COLUMN IF NOT EXISTS slug text;

-- Populate slugs for all existing communities
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id, name FROM groups WHERE slug IS NULL OR slug = '' LOOP
    UPDATE groups
    SET slug = unique_group_slug(
      COALESCE(NULLIF(slugify(r.name), ''), 'community'),
      r.id
    )
    WHERE id = r.id;
  END LOOP;
END;
$$;

-- Make slug required and unique
ALTER TABLE groups ALTER COLUMN slug SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS groups_slug_unique ON groups (slug);

-- Auto-generate slug on new community creation
CREATE OR REPLACE FUNCTION groups_auto_slug() RETURNS trigger AS $$
BEGIN
  IF NEW.slug IS NULL OR NEW.slug = '' THEN
    NEW.slug := unique_group_slug(
      COALESCE(NULLIF(slugify(NEW.name), ''), 'community')
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS groups_slug_trigger ON groups;
CREATE TRIGGER groups_slug_trigger
  BEFORE INSERT ON groups
  FOR EACH ROW EXECUTE FUNCTION groups_auto_slug();
