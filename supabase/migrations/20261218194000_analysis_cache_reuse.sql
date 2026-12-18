BEGIN;
SET LOCAL lock_timeout = '3s';

-- The empty discovery list remains empty. Only the analysis service can
-- remember a canonical lookup for it, with the same expiry as discovery.
ALTER TABLE public.word_variant_choices_cache
  ADD COLUMN resolved_variant jsonb,
  ADD CONSTRAINT resolved_variant_empty_discovery CHECK (
    resolved_variant IS NULL OR (
      choices = '[]'::jsonb AND jsonb_typeof(resolved_variant) = 'object'
      AND resolved_variant ?& ARRAY['lemma','partOfSpeech']
      AND resolved_variant - ARRAY['lemma','partOfSpeech','article'] = '{}'::jsonb
    )
  );

-- Keep the existing unique key and every existing spelling alias intact.
ALTER TABLE public.word_analysis_cache ADD COLUMN display_lemma text;
COMMIT;
