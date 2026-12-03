-- ============================================================================
-- Extend curriculum `track` CHECK enum with 'entrevistas' and 'ana'
-- ----------------------------------------------------------------------------
-- Two new library tabs (owner, 2026-12-03): 'entrevistas' holds every
-- interview, project, sales-call, video and mock-job lesson; 'ana' holds the
-- lessons Ana asks for (shown as "Culona"). Same pattern as
-- 20260422010000_extend_track_enum_aventura.sql: drop each constraint by its
-- exact name and recreate it with the full list.
--
-- Idempotent: DROP ... IF EXISTS + ADD CONSTRAINT in one transaction.
-- ============================================================================

BEGIN;

ALTER TABLE concepts
  DROP CONSTRAINT IF EXISTS concepts_track_check;
ALTER TABLE concepts
  ADD CONSTRAINT concepts_track_check
  CHECK (track IN ('ai', 'travel', 'aventura', 'entrevistas', 'ana'));

ALTER TABLE resources
  DROP CONSTRAINT IF EXISTS resources_track_check;
ALTER TABLE resources
  ADD CONSTRAINT resources_track_check
  CHECK (track IN ('ai', 'travel', 'aventura', 'entrevistas', 'ana'));

ALTER TABLE projects
  DROP CONSTRAINT IF EXISTS projects_track_check;
ALTER TABLE projects
  ADD CONSTRAINT projects_track_check
  CHECK (track IN ('ai', 'travel', 'aventura', 'entrevistas', 'ana'));

ALTER TABLE curriculum_phase_metadata
  DROP CONSTRAINT IF EXISTS curriculum_phase_metadata_track_check;
ALTER TABLE curriculum_phase_metadata
  ADD CONSTRAINT curriculum_phase_metadata_track_check
  CHECK (track IN ('ai', 'travel', 'aventura', 'entrevistas', 'ana'));

COMMIT;
