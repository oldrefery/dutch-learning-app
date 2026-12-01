BEGIN;

CREATE TABLE private.mobile_onboarding_metrics (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ios', 'android')),
  registration_day date NOT NULL,
  reviewed_on_registration_day boolean NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE private.vocabulary_practice_metrics (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  installation_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
  kind text NOT NULL CHECK (kind IN ('articles', 'prepositions')),
  pairs integer NOT NULL CHECK (pairs > 0),
  first_correct integer NOT NULL CHECK (first_correct BETWEEN 0 AND pairs),
  week_correct integer NOT NULL CHECK (week_correct BETWEEN 0 AND pairs),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, installation_id, platform, kind)
);

ALTER TABLE private.mobile_onboarding_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.vocabulary_practice_metrics ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.mobile_onboarding_metrics, private.vocabulary_practice_metrics
  FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.record_mobile_onboarding_metric(
  p_user_id uuid,
  p_platform text,
  p_registration_day date,
  p_reviewed boolean
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE registration_utc_day date;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Invalid metrics account' USING ERRCODE = '42501';
  END IF;

  SELECT (u.created_at AT TIME ZONE 'UTC')::date INTO registration_utc_day
  FROM auth.users u WHERE u.id = p_user_id;

  IF p_platform IS NULL OR p_platform NOT IN ('ios', 'android')
    OR p_reviewed IS NULL OR p_registration_day IS NULL
    OR registration_utc_day IS NULL
    OR abs(p_registration_day - registration_utc_day) > 1 THEN
    RAISE EXCEPTION 'Invalid mobile onboarding metric' USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.mobile_onboarding_metrics AS observed
    (user_id, platform, registration_day, reviewed_on_registration_day)
  VALUES (p_user_id, p_platform, p_registration_day, p_reviewed)
  ON CONFLICT (user_id) DO UPDATE
    SET reviewed_on_registration_day = true
    WHERE observed.registration_day = EXCLUDED.registration_day
      AND EXCLUDED.reviewed_on_registration_day
      AND NOT observed.reviewed_on_registration_day;
  RETURN true;
END;
$$;

CREATE FUNCTION public.record_vocabulary_practice_metric(
  p_user_id uuid,
  p_installation_id uuid,
  p_platform text,
  p_kind text,
  p_pairs integer,
  p_first_correct integer,
  p_week_correct integer
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Invalid metrics account' USING ERRCODE = '42501';
  END IF;

  INSERT INTO private.vocabulary_practice_metrics AS observed
    (user_id, installation_id, platform, kind, pairs, first_correct, week_correct)
  VALUES (p_user_id, p_installation_id, p_platform, p_kind, p_pairs, p_first_correct, p_week_correct)
  ON CONFLICT (user_id, installation_id, platform, kind) DO UPDATE SET
    pairs = EXCLUDED.pairs,
    first_correct = EXCLUDED.first_correct,
    week_correct = EXCLUDED.week_correct,
    updated_at = now()
    WHERE observed.pairs < EXCLUDED.pairs
      AND EXCLUDED.first_correct - observed.first_correct BETWEEN 0 AND EXCLUDED.pairs - observed.pairs
      AND EXCLUDED.week_correct - observed.week_correct BETWEEN 0 AND EXCLUDED.pairs - observed.pairs;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.record_mobile_onboarding_metric(uuid, text, date, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_vocabulary_practice_metric(uuid, uuid, text, text, integer, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_mobile_onboarding_metric(uuid, text, date, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_vocabulary_practice_metric(uuid, uuid, text, text, integer, integer, integer) TO authenticated;

COMMIT;
