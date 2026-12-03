-- ============================================================================
-- Move the hand-written lessons (created since 2026-11-01) out of AI phase 1
-- ----------------------------------------------------------------------------
-- Every lesson loaded by scripts/seed-lesson.ts landed in track 'ai', phase
-- '1'. They move to their own tabs (owner, 2026-12-03): 'entrevistas' in six
-- phases and 'ana' for Ana's presentation. Only track, phase and sort_order
-- change, on the resource and on its concepts (each concept belongs to one
-- lesson: ids are namespaced). Content, progress and review rows are untouched
-- (they key on ids, not on track).
--
-- sort_order: phase 1 newest interview first; the other phases in the order
-- the lessons are meant to be read. seed-lesson.ts keeps an existing row's
-- sort_order, so re-seeding a lesson does not reshuffle its phase.
--
-- On a fresh database (lessons not seeded yet) every UPDATE matches nothing.
-- Idempotent.
-- ============================================================================

BEGIN;

CREATE TEMP TABLE lesson_moves (id text PRIMARY KEY, track text, phase text, sort_order int) ON COMMIT DROP;

INSERT INTO lesson_moves (id, track, phase, sort_order) VALUES
  -- Ana: Data integrity (ALCOA+)
  ('presentacion-alcoa-plus',    'ana',         '1', 10),
  -- 1 · Entrevistas reales, newest first
  ('3y-health-ia',               'entrevistas', '1', 10),
  ('mural',                      'entrevistas', '1', 20),
  ('remote-leverage',            'entrevistas', '1', 30),
  ('sagan',                      'entrevistas', '1', 40),
  ('telepatia',                  'entrevistas', '1', 50),
  ('bertoni',                    'entrevistas', '1', 60),
  ('crimson',                    'entrevistas', '1', 70),
  ('svitla',                     'entrevistas', '1', 80),
  ('3y-health-tecnica-repaso',   'entrevistas', '1', 90),
  ('3y-health-tecnica-v2',       'entrevistas', '1', 100),
  ('3y-health-tecnica',          'entrevistas', '1', 110),
  ('3y-health-v2',               'entrevistas', '1', 120),
  ('3y-health',                  'entrevistas', '1', 130),
  ('interview-brivel-call',      'entrevistas', '1', 140),
  -- 2 · Tus proyectos, como experto (order of 50-aprender/proyectos/README.md)
  ('proyecto-doubland',          'entrevistas', '2', 10),
  ('proyecto-valley',            'entrevistas', '2', 20),
  ('proyecto-flopiti',           'entrevistas', '2', 30),
  ('proyecto-perplace',          'entrevistas', '2', 40),
  ('proyecto-e-translator',      'entrevistas', '2', 50),
  ('proyecto-landing',           'entrevistas', '2', 60),
  ('proyecto-brivel',            'entrevistas', '2', 70),
  ('proyecto-powtoon',           'entrevistas', '2', 80),
  -- 3 · Llamadas y ventas
  ('ventas-01-presentarte',      'entrevistas', '3', 10),
  ('ventas-02-descubrimiento',   'entrevistas', '3', 20),
  ('ventas-03-plata',            'entrevistas', '3', 30),
  ('ventas-04-objeciones',       'entrevistas', '3', 40),
  ('ventas-05-cierre',           'entrevistas', '3', 50),
  ('ventas-06-simulacros',       'entrevistas', '3', 60),
  -- 4 · Videos y presentaciones, newest first
  ('monogram',                   'entrevistas', '4', 10),
  ('magic-hour-video',           'entrevistas', '4', 20),
  ('loom-intro-texas',           'entrevistas', '4', 30),
  -- 5 · Práctica: trabajos ficticios
  ('mockjob-kelvane-logistics',  'entrevistas', '5', 10),
  ('mockjob-oakhollow-learning', 'entrevistas', '5', 20),
  ('mockjob-pocketlark-games',   'entrevistas', '5', 30),
  ('mockjob-threadmoss-ai',      'entrevistas', '5', 40),
  -- 6 · Temas técnicos
  ('aws-cicd',                   'entrevistas', '6', 10);

UPDATE resources r
SET track = m.track,
    phase = m.phase::study_phase,
    sort_order = m.sort_order,
    updated_at = NOW()
FROM lesson_moves m
WHERE r.id = m.id;

UPDATE concepts c
SET track = m.track,
    phase = m.phase::study_phase,
    updated_at = NOW()
FROM resource_concepts rc
JOIN lesson_moves m ON m.id = rc.resource_id
WHERE c.id = rc.concept_id;

COMMIT;
