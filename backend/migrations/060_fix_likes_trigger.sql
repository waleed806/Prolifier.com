-- Fix 1: prevent the likes trigger from going below 0
CREATE OR REPLACE FUNCTION update_post_likes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.posts SET likes = likes + 1 WHERE id = NEW.post_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.posts SET likes = GREATEST(0, likes - 1) WHERE id = OLD.post_id;
  END IF;
  RETURN NULL;
END;
$$;

-- Fix 2: zero out any posts that already went negative
UPDATE public.posts SET likes = 0 WHERE likes < 0;

-- Fix 3: resync counts that drifted from the actual post_likes rows
UPDATE public.posts p
SET likes = (SELECT COUNT(*) FROM public.post_likes pl WHERE pl.post_id = p.id)
WHERE likes != (SELECT COUNT(*) FROM public.post_likes pl WHERE pl.post_id = p.id);
