CREATE INDEX IF NOT EXISTS listings_published_kind_created_idx
  ON public.listings (kind, created_at DESC, id ASC)
  WHERE status = 'published';
