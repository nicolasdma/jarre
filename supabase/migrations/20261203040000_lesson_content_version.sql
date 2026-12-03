-- A fingerprint of everything a lesson page shows that is the same for every
-- learner: the resource row, its sections, quizzes, video segments, drills and
-- concepts. The app keeps a lesson's content in memory and asks only for this
-- fingerprint on each visit (one small answer instead of several hundred kB
-- from a database 200 ms away); any write to any of those rows changes it, so
-- a re-seeded lesson shows at the next load.
--
-- SECURITY INVOKER: it sees only what the caller's row level security allows,
-- so a caller who cannot read a lesson gets the fingerprint of nothing.

CREATE OR REPLACE FUNCTION public.lesson_content_version(p_resource_id text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT md5(concat_ws('|',
    (SELECT md5(r::text) FROM resources r WHERE r.id = p_resource_id),
    (SELECT md5(coalesce(string_agg(md5(s::text), '' ORDER BY s.id), ''))
       FROM resource_sections s WHERE s.resource_id = p_resource_id),
    (SELECT md5(coalesce(string_agg(md5(q::text), '' ORDER BY q.id), ''))
       FROM inline_quizzes q JOIN resource_sections s ON s.id = q.section_id
      WHERE s.resource_id = p_resource_id),
    (SELECT md5(coalesce(string_agg(md5(v::text), '' ORDER BY v.id), ''))
       FROM video_segments v JOIN resource_sections s ON s.id = v.section_id
      WHERE s.resource_id = p_resource_id),
    (SELECT md5(coalesce(string_agg(md5(d::text), '' ORDER BY d.id), ''))
       FROM lesson_drills d WHERE d.resource_id = p_resource_id),
    (SELECT md5(coalesce(string_agg(md5(rc::text) || md5(c::text), '' ORDER BY rc.concept_id, rc.is_prerequisite), ''))
       FROM resource_concepts rc JOIN concepts c ON c.id = rc.concept_id
      WHERE rc.resource_id = p_resource_id)
  ));
$$;

REVOKE ALL ON FUNCTION public.lesson_content_version(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lesson_content_version(text) TO authenticated, service_role;
