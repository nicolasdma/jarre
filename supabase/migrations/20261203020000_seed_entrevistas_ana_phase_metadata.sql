-- ============================================================================
-- Seed phase metadata for the `entrevistas` and `ana` tracks
-- ----------------------------------------------------------------------------
-- Phase names match getPhaseNames() in src/lib/translations.ts.
-- Idempotent via ON CONFLICT (track, phase) DO UPDATE.
-- ============================================================================

BEGIN;

INSERT INTO curriculum_phase_metadata (
  track, phase, sort_order, is_primary,
  title_es, title_en,
  objective_es, objective_en,
  outcomes_es, outcomes_en
) VALUES
  ('entrevistas', '1', 1, TRUE,
   'Entrevistas reales', 'Real interviews',
   'Prepararse para cada entrevista real: la empresa, el rol, las preguntas probables y las respuestas dichas en voz alta.',
   'Prepare for each real interview: the company, the role, the likely questions and the answers said out loud.',
   ARRAY[]::text[], ARRAY[]::text[]),
  ('entrevistas', '2', 2, TRUE,
   'Tus proyectos, como experto', 'Your projects, as an expert',
   'Contar cada proyecto propio con la profundidad de quien lo construyó.',
   'Tell each of your own projects with the depth of the person who built it.',
   ARRAY[]::text[], ARRAY[]::text[]),
  ('entrevistas', '3', 3, TRUE,
   'Llamadas y ventas', 'Calls and sales',
   'Presentarse, descubrir la necesidad, hablar de plata, responder objeciones y cerrar en una llamada.',
   'Introduce yourself, find the need, talk money, answer objections and close on a call.',
   ARRAY[]::text[], ARRAY[]::text[]),
  ('entrevistas', '4', 4, TRUE,
   'Videos y presentaciones', 'Videos and presentations',
   'Grabar videos de presentación y pitches cortos que se entienden a la primera.',
   'Record intro videos and short pitches that land the first time.',
   ARRAY[]::text[], ARRAY[]::text[]),
  ('entrevistas', '5', 5, TRUE,
   'Práctica: trabajos ficticios', 'Practice: fictional jobs',
   'Simulacros de llamada real sobre trabajos inventados, sin respuestas preparadas.',
   'Real-call mocks on invented jobs, with no prepared answers.',
   ARRAY[]::text[], ARRAY[]::text[]),
  ('entrevistas', '6', 6, TRUE,
   'Temas técnicos', 'Technical topics',
   'Los temas técnicos que preguntan en las entrevistas, de cero a poder explicarlos.',
   'The technical topics interviews ask about, from zero to explaining them.',
   ARRAY[]::text[], ARRAY[]::text[]),
  ('ana', '1', 1, TRUE,
   'Data integrity (ALCOA+)', 'Data integrity (ALCOA+)',
   'Entender y presentar en inglés ALCOA+ y la integridad de datos en investigación clínica.',
   'Understand and present ALCOA+ and data integrity in clinical research, in English.',
   ARRAY[]::text[], ARRAY[]::text[])
ON CONFLICT (track, phase) DO UPDATE SET
  sort_order   = EXCLUDED.sort_order,
  is_primary   = EXCLUDED.is_primary,
  title_es     = EXCLUDED.title_es,
  title_en     = EXCLUDED.title_en,
  objective_es = EXCLUDED.objective_es,
  objective_en = EXCLUDED.objective_en,
  outcomes_es  = EXCLUDED.outcomes_es,
  outcomes_en  = EXCLUDED.outcomes_en,
  updated_at   = NOW();

COMMIT;
