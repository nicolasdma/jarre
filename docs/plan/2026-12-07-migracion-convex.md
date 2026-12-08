# Migración de Jarre: de Supabase a Convex

Fecha: 2026-12-07 · Estado: plan listo para ejecutar, nada implementado.

Decisión del dueño (2026-12-07): "no vamos a cancelar Supabase, pero ya podemos avanzar con Convex". Sin fecha límite. Tiene que terminar con Jarre entero en Convex y Supabase borrable.

Este documento es solo el plan. Todo lo que dice del estado actual se midió el 2026-12-07 en modo lectura. Cada número lleva su productor en el Anexo A. Si una medición nueva contradice este plan, el plan es la hipótesis y gana la medición.

## 0. Resumen en una página

- **Qué hay hoy** (medido):
  - 76 tablas en producción. Solo 41 las usa el código. Las otras 35 están muertas y no se migran.
  - 368 consultas `.from(` en 87 archivos, más 2 RPC. Todas corren en el servidor (rutas, páginas de servidor, librerías y scripts). El navegador solo usa Supabase para login.
  - 2 usuarios en Auth (el dueño con email y Google, un invitado con Google). El registro está cerrado.
  - 2 buckets: `lesson-audio` (441 audios, 181,6 MB, en uso) y `source-documents` (5 PDF, 3,3 MB, sin uso).
  - 0 suscripciones realtime, 0 edge functions, 0 cron, 0 server actions.
  - Datos vivos: unos 18 MB sin contar `pipeline_jobs.stage_outputs` (39 MB de salidas intermedias).
- **Hacia dónde va**:
  - Convex es la única base y el esquema de Convex es la única fuente de verdad. Los tipos salen de ahí.
  - Una capa de datos fina (`src/data/`): un puerto por dominio y un adaptador de Convex. Rutas, páginas y librerías no importan ningún SDK de backend. Una regla de lint lo impide.
  - Convex se usa solo desde el servidor de Next. La interfaz no cambia y las 67 rutas de API conservan su contrato (URL, entrada, salida).
  - Las reglas de RLS pasan a chequeos dentro de las funciones de Convex, con envoltorios comunes.
  - Login con Convex Auth v2. Archivos en el almacenamiento de Convex.
- **Cómo se migra**: un solo corte ("big bang") sobre una rama de integración. Hay un solo usuario real y pocos datos: mover todo tarda minutos. Supabase queda intacto y sin escrituras como respaldo hasta que el dueño lo borre.
- **Cómo se reparte**: fase 0 sola (esquema, capa de datos, login, arnés de pruebas). Después 9 frentes en paralelo, cada uno en su worktree, sin archivos compartidos. Después integración, migración de datos, corte y limpieza.
- **Convex recomendado**: un equipo de Convex nuevo solo para Jarre, en plan Starter (0 USD de base, se paga solo el exceso). Costo esperado: 0 USD por mes. Nunca en el equipo de la landing: las cuotas son por equipo y el de la landing está cerca de su tope.
- **Decisiones del dueño**: 5, en la sección 7.

## 1. Inventario medido

### 1.1 Tablas vivas (41): se migran

"Archivos que la usan" cuenta archivos con un `.from(` a esa tabla, sin tests. "kB" es el tamaño de las filas como JSON.

| Tabla | Filas | kB | Fila máx kB | Archivos que la usan | Dominio |
|---|---:|---:|---:|---:|---|
| concept_cards | 963 | 438 | 1.1 | 8 | contenido |
| concept_prerequisites | 361 | 29 | 0.1 | 2 | contenido |
| concept_progress | 255 | 82 | 0.4 | 16 | progreso |
| concepts | 691 | 404 | 2.2 | 17 | contenido |
| consumption_log | 28 | 15 | 0.7 | 5 | recursosPropios |
| curriculum_phase_metadata | 31 | 34 | 2.1 | 1 | contenido |
| evaluation_questions | 7 | 2 | 0.3 | 5 | evaluaciones |
| evaluation_responses | 7 | 13 | 2.2 | 3 | evaluaciones |
| evaluations | 13 | 5 | 0.4 | 6 | evaluaciones |
| exercise_results | 44 | 20 | 0.5 | 1 | progreso |
| inline_quizzes | 982 | 838 | 1.9 | 5 | contenido |
| insight_suggestions | 0 | 0 | 0 | 2 | recursosPropios |
| learn_progress | 52 | 86 | 10.6 | 2 | progreso |
| learner_concept_memory | 11 | 17 | 2.8 | 4 | voz |
| learner_evidence | 221 | 111 | 0.7 | 2 | voz |
| lesson_drills | 787 | 1027 | 5.4 | 8 | contenido |
| mastery_history | 25 | 7 | 0.3 | 4 | progreso |
| pipeline_jobs | 64 | 39256 | 4094.9 | 3 | recursosPropios |
| processed_lemonsqueezy_events | 9 | 1 | 0.1 | 1 | cuenta |
| processed_stripe_events | 1 | 0 | 0.1 | 1 | cuenta |
| project_concepts | 40 | 3 | 0.1 | 3 | contenido |
| project_progress | 1 | 0 | 0.3 | 3 | progreso |
| projects | 11 | 10 | 1.4 | 3 | contenido |
| question_bank | 690 | 601 | 1.8 | 7 | contenido |
| quiz_translations | 27 | 22 | 1.1 | 1 | traducciones |
| resource_concepts | 1138 | 110 | 0.1 | 10 | contenido |
| resource_notes | 9 | 14 | 2.7 | 4 | notas |
| resource_sections | 475 | 3389 | 163.4 | 15 | contenido |
| resource_translations | 7 | 14 | 2.2 | 1 | traducciones |
| resources | 350 | 1446 | 386.6 | 19 | contenido |
| review_schedule | 792 | 462 | 0.6 | 10 | repaso |
| section_annotations | 685 | 352 | 1.8 | 1 | notas |
| section_translations | 9 | 32 | 4.3 | 1 | traducciones |
| token_usage | 790 | 142 | 0.2 | 5 | cuenta |
| user_profiles | 1 | 1 | 0.5 | 17 | cuenta |
| user_resource_concepts | 189 | 90 | 0.7 | 9 | recursosPropios |
| user_resources | 30 | 630 | 56.9 | 10 | recursosPropios |
| video_segments | 253 | 89 | 0.4 | 2 | contenido |
| voice_sessions | 281 | 423 | 10.3 | 12 | voz |
| voice_transcripts | 32559 | 7170 | 2.4 | 6 | voz |
| xp_events | 172 | 37 | 0.2 | 0 | progreso |

Notas:

- `pipeline_jobs`: 39.217 de sus kB son la columna `stage_outputs` (hasta 4,1 MB por fila). Supera el tope de 1 MiB por documento de Convex. Ver 3.6.
- `resources.interview` llega a 360,6 kB por fila y `user_resources.raw_content` a 53,8 kB. Entran en un documento, pero encarecen cada lectura de lista. Ver 3.6.
- `voice_transcripts` es la única tabla con volumen: 32.559 filas, 7 MB. Creció con 136 sesiones de voz en noviembre de 2026.
- `xp_events` no tiene ningún `.from(`: la escribe la función SQL `award_xp`. Se migra como registro.
- El último `pipeline_jobs` es del 2026-04-24. Hay 5 trabajos colgados en `processing`.

Columnas, tipos y relaciones de cada tabla viva (del OpenAPI de PostgREST en producción; `?` es nullable, `→` es clave foránea):

**contenido**

- `concepts`: id PK: text; name: text; slug: text; canonical_definition: text; phase: study_phase; created_at: timestamptz; updated_at: timestamptz; track: text.
- `concept_prerequisites`: concept_id PK: text → concepts; prerequisite_id PK: text → concepts.
- `resources`: id PK: text; title: text; type: resource_type; url: text?; author: text?; phase: study_phase; description: text?; estimated_hours: numeric?; created_at: timestamptz; updated_at: timestamptz; sort_order: integer; start_page: integer?; end_page: integer?; is_archived: boolean; activate_data: jsonb?; created_by: uuid?; language: text?; curriculum_source: text; track: text; interview: jsonb?.
- `resource_concepts`: resource_id PK: text → resources; concept_id PK: text → concepts; is_prerequisite: boolean.
- `resource_sections`: id PK: uuid; resource_id: text → resources; concept_id: text → concepts; section_title: text; sort_order: integer; content_markdown: text; content_original: text?; start_page: integer?; end_page: integer?; paragraph_range: integer[]?; segmentation_confidence: real?; manually_reviewed: boolean?; created_at: timestamptz?.
- `inline_quizzes`: id PK: uuid; section_id: uuid → resource_sections; position_after_heading: text; sort_order: integer; format: text; question_text: text; options: jsonb?; correct_answer: text; explanation: text; academic_reference: text?; is_active: boolean?; created_at: timestamptz?; justification_hint: text?.
- `video_segments`: id PK: uuid; section_id: uuid → resource_sections; position_after_heading: text; sort_order: integer; youtube_video_id: text; start_seconds: integer; end_seconds: integer; label: text?; created_at: timestamptz?.
- `lesson_drills`: id PK: uuid; resource_id: text → resources; slug: text; priority: integer; title: text; text_en: text; text_es: text?; audio_path: text?; created_at: timestamptz; updated_at: timestamptz; concept_id: text? → concepts; segments: jsonb?.
- `question_bank`: id PK: uuid; concept_id: text → concepts; type: question_bank_type; question_text: text; expected_answer: text?; difficulty: smallint; related_concept_id: text? → concepts; is_active: boolean; created_at: timestamptz; updated_at: timestamptz; resource_section_id: uuid? → resource_sections; format: text; options: jsonb?; correct_answer: text?; explanation: text?.
- `concept_cards`: id PK: uuid; concept_id: text → concepts; card_type: text; front_content: jsonb; back_content: jsonb; difficulty: smallint; related_concept_id: text? → concepts; is_active: boolean; created_at: timestamptz.
- `projects`: id PK: text; title: text; phase: study_phase; description: text; deliverables: text[]; created_at: timestamptz; updated_at: timestamptz; track: text.
- `project_concepts`: project_id PK: text → projects; concept_id PK: text → concepts.
- `curriculum_phase_metadata`: phase PK: study_phase; sort_order: integer; is_primary: boolean; title_es: text; title_en: text; objective_es: text; objective_en: text; outcomes_es: text[]; outcomes_en: text[]; created_at: timestamptz; updated_at: timestamptz; track PK: text.

**traducciones**

- `section_translations`: id PK: uuid; section_id: uuid → resource_sections; language: text; section_title: text; content_markdown: text; content_hash: text; translated_at: timestamptz?.
- `resource_translations`: id PK: uuid; resource_id: text → resources; language: text; activate_data: jsonb; content_hash: text; translated_at: timestamptz?.
- `quiz_translations`: id PK: uuid; quiz_id: uuid → inline_quizzes; language: text; question_text: text; options: jsonb?; explanation: text; justification_hint: text?; content_hash: text; translated_at: timestamptz?.

**progreso**

- `concept_progress`: id PK: uuid; user_id: uuid; concept_id: text → concepts; level: mastery_level; last_evaluated_at: timestamptz?; created_at: timestamptz; updated_at: timestamptz; level_1_score: integer?; level_2_project_id: text? → projects; level_3_score: integer?.
- `mastery_history`: id PK: uuid; user_id: uuid; concept_id: text → concepts; old_level: mastery_level; new_level: mastery_level; trigger_type: mastery_trigger_type; trigger_id: text?; created_at: timestamptz.
- `learn_progress`: id PK: uuid; user_id: uuid; resource_id: text → resources; current_step: text; active_section: integer; completed_sections: integer[]; section_state: jsonb; created_at: timestamptz; updated_at: timestamptz; review_state: jsonb?.
- `project_progress`: id PK: uuid; user_id: uuid; project_id: text → projects; status: project_status; notes: text?; started_at: timestamptz?; completed_at: timestamptz?; created_at: timestamptz; updated_at: timestamptz.
- `exercise_results`: id PK: uuid; user_id: uuid; exercise_id: text; section_id: uuid? → resource_sections; concept_id: text? → concepts; exercise_type: text; score: integer; is_correct: boolean; details: jsonb; attempt_number: integer; time_spent_seconds: integer?; created_at: timestamptz?.
- `xp_events`: id PK: uuid; user_id: uuid; xp_amount: integer; source: text; source_id: text?; created_at: timestamptz.

**repaso**

- `review_schedule`: id PK: uuid; user_id: uuid; question_id: uuid? → question_bank; ease_factor: real; interval_days: integer; repetition_count: integer; next_review_at: timestamptz; last_reviewed_at: timestamptz?; last_rating: review_rating?; correct_count: integer; incorrect_count: integer; streak: integer; created_at: timestamptz; updated_at: timestamptz; confidence_level: smallint?; fsrs_stability: real?; fsrs_difficulty: real?; fsrs_state: smallint?; fsrs_reps: integer?; fsrs_lapses: integer?; fsrs_last_review: timestamptz?; card_id: uuid? → concept_cards.

**evaluaciones**

- `evaluations`: id PK: uuid; user_id: uuid; resource_id: text → resources; status: evaluation_status; overall_score: integer?; prompt_version: text; created_at: timestamptz; completed_at: timestamptz?; predicted_score: integer?; voice_session_id: uuid? → voice_sessions; eval_method: text.
- `evaluation_questions`: id PK: uuid; evaluation_id: uuid → evaluations; concept_id: text → concepts; type: evaluation_type; question: text; incorrect_statement: text?; related_concept_id: text? → concepts; created_at: timestamptz.
- `evaluation_responses`: id PK: uuid; question_id: uuid → evaluation_questions; user_answer: text; is_correct: boolean?; score: integer?; feedback: text?; created_at: timestamptz.

**voz**

- `voice_sessions`: id PK: uuid; user_id: uuid; section_id: uuid? → resource_sections; started_at: timestamptz; ended_at: timestamptz?; duration_seconds: integer?; turn_count: integer?; cached_summary: text?; session_type: text; resource_id: text? → resources; user_resource_id: uuid? → user_resources; practice_result: jsonb?; last_activity_at: timestamptz?; client_diag: jsonb?; digest_status: text; digest_attempts: smallint; digest_updated_at: timestamptz?.
- `voice_transcripts`: id PK: uuid; session_id: uuid → voice_sessions; role: text; text: text; timestamp: timestamptz; client_turn_id: text?; client_seq: bigint?.
- `learner_concept_memory`: id PK: uuid; user_id: uuid; concept_id: text; misconceptions: jsonb; strengths: jsonb; escalation_level: text?; updated_at: timestamptz; analogies: jsonb?; open_questions: jsonb?; personal_examples: jsonb?; connections_made: jsonb?; mastery: smallint?; last_seen_at: timestamptz?; asked_questions: jsonb.
- `learner_evidence`: id PK: bigint; user_id: uuid; resource_id: text → resources; section_id: uuid? → resource_sections; concept_id: text? → concepts; session_id: uuid? → voice_sessions; transcript_seq: integer?; source: text; kind: text; verdict: text?; resolved: boolean?; statement: text; quote: text?; at: timestamptz; digest_version: smallint?.

**notas**

- `section_annotations`: id PK: uuid; user_id: uuid; section_id: uuid → resource_sections; selected_text: text; prefix: text; suffix: text; segment_index: integer; note: text?; created_at: timestamptz; updated_at: timestamptz.
- `resource_notes`: id PK: uuid; user_id: uuid; resource_id: text → resources; sections: jsonb; created_at: timestamptz; updated_at: timestamptz; canvas_data: jsonb?; split_position: integer?.

**recursosPropios**

- `user_resources`: id PK: uuid; user_id: uuid; title: text; url: text?; type: text; raw_content: text?; user_notes: text?; summary: text?; extracted_concepts: jsonb?; coverage_score: real?; status: text; created_at: timestamptz; updated_at: timestamptz.
- `user_resource_concepts`: id PK: uuid; user_resource_id: uuid → user_resources; concept_id: text → concepts; relationship: text; relevance_score: real?; extracted_concept_name: text; explanation: text?; source: text; created_at: timestamptz.
- `consumption_log`: id PK: uuid; user_id: uuid; resource_id: text? → resources; user_resource_id: uuid? → user_resources; event_type: text; concepts_touched: text[]?; notes: text?; metadata: jsonb?; created_at: timestamptz.
- `insight_suggestions`: id PK: uuid; user_id: uuid; type: text; title: text; description: text; action_type: text; action_data: jsonb?; concept_ids: uuid[]?; priority: real?; status: text; created_at: timestamptz; expires_at: timestamptz?.
- `pipeline_jobs`: id PK: uuid; user_id: uuid; url: text; video_id: text?; title: text?; language: text?; status: text; current_stage: text?; stages_completed: integer?; total_stages: integer?; resource_id: text?; error: text?; failed_stage: text?; stage_outputs: jsonb?; tokens_used: integer?; created_at: timestamptz?; updated_at: timestamptz?; curriculum_resource_id: uuid? → curriculum_resources.

**cuenta**

- `user_profiles`: id PK: uuid; display_name: text?; current_phase: study_phase; total_evaluations: integer; streak_days: integer; last_active_at: timestamptz?; created_at: timestamptz; updated_at: timestamptz; language: text; total_xp: integer; xp_level: integer; daily_xp_earned: integer; daily_xp_date: date; daily_xp_target: integer; longest_streak: integer; stripe_customer_id: text?; subscription_status: text; lemonsqueezy_customer_id: text?; lemonsqueezy_subscription_id: text?.
- `token_usage`: id PK: uuid; user_id: uuid; category: text; tokens: integer; created_at: timestamptz.
- `processed_stripe_events`: event_id PK: text; processed_at: timestamptz.
- `processed_lemonsqueezy_events`: event_id PK: text; processed_at: timestamptz.

Claves a tener en cuenta:

- `concepts`, `resources` y `projects` tienen `id` de texto (un slug). Las URL los usan (`/learn/<id>`).
- El resto usa UUID. `scripts/seed-lesson.ts` deriva UUID estables del contenido (`stableUuid`) para que volver a cargar una lección actualice en su lugar y el progreso de repaso sobreviva.
- `learner_evidence.id` es `bigint` (secuencia).
- 9 enums de Postgres: `resource_type`, `study_phase`, `mastery_level`, `evaluation_type`, `evaluation_status`, `project_status`, `question_bank_type`, `review_rating`, `mastery_trigger_type`.
- 69 índices creados en las migraciones.

### 1.2 Tablas muertas (35): se borran, no se migran

Ninguna tiene un `.from(` ni aparece por nombre en `src/`, `scripts/` o `engine/`. 28 de ellas ni siquiera están en `supabase/migrations/`: se crearon a mano en un diseño anterior.

| Tabla | Filas | kB | En migraciones SQL |
|---|---:|---:|---|
| concept_edition_mappings | 0 | 0 | no (creada a mano) |
| concept_translations | 26 | 16 | no (creada a mano) |
| credit_transactions | 6 | 1 | no (creada a mano) |
| curricula | 1 | 6 | no (creada a mano) |
| curriculum_concepts | 190 | 59 | no (creada a mano) |
| curriculum_documents | 89 | 27 | no (creada a mano) |
| curriculum_phases | 6 | 3 | no (creada a mano) |
| curriculum_resources | 22 | 11 | sí |
| document_concept_prerequisites | 64 | 9 | no (creada a mano) |
| document_concepts | 190 | 93 | no (creada a mano) |
| document_families | 1 | 0 | no (creada a mano) |
| document_figures | 0 | 0 | no (creada a mano) |
| document_phases | 100 | 25 | no (creada a mano) |
| document_sections | 46 | 730 | no (creada a mano) |
| extracted_content | 2 | 79 | no (creada a mano) |
| flagged_questions | 0 | 0 | sí |
| generated_activate_content | 2 | 9 | no (creada a mano) |
| generated_expectations | 122 | 80 | no (creada a mano) |
| generated_inline_quizzes | 122 | 107 | no (creada a mano) |
| generated_misconceptions | 94 | 63 | no (creada a mano) |
| generated_questions | 415 | 493 | no (creada a mano) |
| ingestion_jobs | 5 | 7 | no (creada a mano) |
| legacy_curricula | 4 | 1 | sí |
| legacy_curriculum_phases | 6 | 1 | sí |
| pipeline_artifacts | 6 | 2 | no (creada a mano) |
| section_notes | 9 | 107 | sí |
| source_documents | 90 | 52 | no (creada a mano) |
| user_annotations | 0 | 0 | no (creada a mano) |
| user_credits | 2 | 0 | no (creada a mano) |
| user_learn_progress | 2 | 7 | no (creada a mano) |
| user_mastery | 5 | 2 | no (creada a mano) |
| user_mastery_history | 1 | 0 | no (creada a mano) |
| user_notes | 0 | 0 | sí |
| user_review_schedule | 62 | 31 | no (creada a mano) |
| voice_tool_calls | 0 | 0 | sí |

Notas:

- `curricula`, `curriculum_phases` y `curriculum_resources` están en `TABLES` pero ninguna consulta las usa.
- `section_notes` tiene 9 filas con texto del dueño (hasta 23,6 kB cada una) y ninguna pantalla que las lea. Ver decisión 3 en la sección 7.
- `user_notes` (0 filas): las 7 coincidencias en el código son la columna `user_resources.user_notes`, no la tabla.
- Todo lo muerto queda en el archivo final de Supabase (sección 4.6).

### 1.3 Funciones SQL, RPC y triggers

| Objeto | Qué hace | Quién lo llama | Destino |
|---|---|---|---|
| `award_xp(user, xp, source, source_id)` | Suma XP, racha, nivel y meta diaria con la fila bloqueada, y escribe `xp_events` | `src/lib/xp.ts` (4 llamadores) | Mutación de Convex (una mutación ya es una transacción serializable) |
| `lesson_content_version(resource_id)` | Huella md5 de todo el contenido compartido de una lección | `src/lib/lessons/lesson-content.ts` | Campo `content_version` en `resources`, que sube en cada escritura de contenido. Ver 3.6 |
| `handle_new_user()` + trigger en `auth.users` | Crea la fila de `user_profiles` al registrarse | Supabase Auth | `createUser` de Convex Auth |
| `update_updated_at()` + 10 triggers | Pone `updated_at` en cada UPDATE de 10 tablas | Postgres | Ayudante `patchRow` de `convex/lib/rows.ts` |
| `set_resource_curriculum_source()` + trigger | Deriva `curriculum_source` de `created_by` | Postgres | Ayudante de escritura de `resources` |
| `debit_credits`, `refund_credits`, `update_section_progress` | Créditos y progreso de un diseño anterior | Nadie (0 referencias) | Muertas: se borran |

Los 10 triggers de `updated_at` están en: `concept_progress`, `concepts`, `project_progress`, `projects`, `question_bank`, `resource_notes`, `resources`, `review_schedule`, `user_notes`, `user_profiles`.

### 1.4 Políticas RLS y qué protege cada una

Medido en `supabase/migrations/`: 97 sentencias `CREATE POLICY` y 18 `DROP POLICY`. Quedan vigentes unas 90 sobre las tablas con migración. El resto hasta las 126 que contó el dueño está en las 28 tablas creadas a mano, que están muertas.

No se pudo leer `pg_policies` de producción: hace falta la contraseña de la base y este plan no la usa. La fase 0 cierra la lista corriendo `supabase/checks/rls_audit.sql` (solo lee catálogos).

Todas las políticas caen en 6 familias. La columna de la derecha es la regla que las reemplaza (sección 3.4):

| Familia | Tablas | Regla en Postgres | Regla en Convex |
|---|---|---|---|
| A. Fila propia | `concept_progress`, `consumption_log`, `evaluations`, `exercise_results`, `insight_suggestions`, `learn_progress`, `learner_concept_memory`, `mastery_history`, `pipeline_jobs`, `project_progress`, `resource_notes`, `review_schedule`, `section_annotations`, `user_profiles`, `user_resources`, `voice_sessions`, `xp_events` | `auth.uid() = user_id` por operación (SELECT, INSERT, UPDATE y, donde existe, DELETE) | `ownRows` |
| B. Propia a través del padre | `evaluation_questions` y `evaluation_responses` (por `evaluations`), `user_resource_concepts` (por `user_resources`), `voice_transcripts` (por `voice_sessions`) | `EXISTS (SELECT 1 FROM padre WHERE padre.user_id = auth.uid())` | `ownsParent` |
| C. Contenido: lee cualquier usuario con sesión, no escribe nadie | `concepts`, `concept_cards`, `question_bank`, `concept_prerequisites`, `resource_concepts`, `projects`, `project_concepts`, `curriculum_phase_metadata`, `resource_sections`, `inline_quizzes`, `video_segments`, `lesson_drills`, las 3 de traducciones | `FOR SELECT TO authenticated USING (true)`, sin privilegio de escritura | `contentRead` + escritura solo de servicio |
| D. Recurso base o propio | `resources` | `created_by IS NULL OR created_by = auth.uid()` | `canReadResource` |
| E. Solo servicio | `processed_stripe_events`, `processed_lemonsqueezy_events`; escritura de `token_usage`, de traducciones y de `learner_evidence` | Sin política: solo `service_role` | `serviceOnly` |
| F. Lectura propia sin escritura | `token_usage` (lee), `learner_evidence` (lee y borra) | SELECT (y DELETE) con `user_id = auth.uid()` | `ownRows` solo en lectura (y borrado) |

Además:

- `anon` no tiene ningún privilegio en `public` (`20261118010000_rls_lockdown.sql`).
- `storage.objects`: una política, `lesson_audio_authenticated_read` (lee cualquier usuario con sesión).
- Encima de RLS hay una lista de cuentas permitidas (`src/lib/api/allow-list.ts`): una sesión válida no alcanza, la cuenta tiene que estar en `ALLOWED_USER_IDS`.

### 1.5 Login

| Flujo | Dónde | Llamada |
|---|---|---|
| Entrar con contraseña | `src/app/(auth)/login/page.tsx` | `signInWithPassword` |
| Entrar con Google | `login/page.tsx`, `signup/page.tsx` | `signInWithOAuth` |
| Vuelta de OAuth | `src/app/auth/callback/route.ts` | `exchangeCodeForSession` |
| Registro (cerrado en producción, `signupOpen()`) | `src/app/(auth)/signup/page.tsx` | `signUp` |
| Olvidé la contraseña | `src/app/(auth)/forgot-password/page.tsx` | `resetPasswordForEmail` |
| Nueva contraseña | `src/app/(auth)/reset-password/page.tsx` | `updateUser` |
| Salir | `src/components/logout-button.tsx` | `signOut` |
| Quién está en sesión | `src/lib/supabase/verified-user.ts`, `session.ts`, `src/proxy.ts`, `src/lib/api/middleware.ts` | `getClaims` (verifica el token en el servidor) |
| Sesión para el cliente | `src/app/layout.tsx` | `getSession` |

Usuarios en `auth.users`: 2. Uno con proveedores email y Google (último ingreso 2026-12-03). Uno solo con Google (creado el 2026-11-17). `user_profiles` tiene 1 fila.

Hay dos clientes de servidor: el de sesión (respeta RLS) y el admin (`createAdminClient`, salta RLS). El admin lo usan 12 archivos de `src/`: webhooks de pago, ingesta de transcripciones de voz (autenticada con un token de escritura por sesión), cierre de sesión de voz, uso de tokens, límites, traducciones y el pipeline. También todos los scripts.

### 1.6 Almacenamiento

| Bucket | Objetos | Tamaño | Uso en el código | Destino |
|---|---:|---:|---|---|
| `lesson-audio` (privado, tope 10 MB, m4a y mp3) | 441 m4a | 181,6 MB | Sube `scripts/seed-lesson.ts`. Firma URL por 3 días `src/lib/lessons/drills.ts` y `src/app/api/feed/sign-audio/route.ts` | Se migra |
| `source-documents` (privado) | 5 PDF | 3,3 MB | Ninguno | Muerto: queda en el archivo |

### 1.7 Realtime, edge functions y cron

Ninguno. 0 `.channel(`, 0 `postgres_changes`, no existe `supabase/functions/`, no hay `pg_cron` ni `vercel.json`. El trabajo en segundo plano corre con `after()` de Next en 5 archivos (digest de voz, memoria de lección, toque de actividad).

### 1.8 Rutas, páginas y librerías que tocan la base

Totales: 67 `route.ts` en `src/app/api/` (60 archivos de API tocan la base o la sesión, 139 consultas), 9 páginas de servidor con consultas (32), 33 archivos de `src/lib/` (141), 2 componentes de servidor (2), 11 scripts (54). No hay server actions.

| Ruta (carpeta) | Archivos | Consultas | Tablas | Cliente |
|---|---:|---:|---|---|
| api/annotations | 1 | 4 | section_annotations | usuario |
| api/billing | 3 | 2 | user_profiles, voice_sessions | usuario |
| api/byok | 1 | 0 | ninguna (solo sesión) | usuario |
| api/concepts | 1 | 1 | concepts | usuario |
| api/curriculum | 2 | 1 | resources | usuario |
| api/engagement | 1 | 1 | user_profiles | usuario |
| api/evaluate | 8 | 23 | concept_progress, concepts, evaluation_questions, evaluation_responses, evaluations, mastery_history, resource_concepts, voice_sessions, voice_transcripts | usuario |
| api/exercises | 1 | 2 | exercise_results | usuario |
| api/feed | 1 | 1 | lesson_drills | usuario |
| api/insights | 1 | 2 | insight_suggestions | usuario |
| api/interview | 3 | 6 | lesson_drills, resource_sections, resources | usuario |
| api/learn | 1 | 3 | learn_progress | usuario |
| api/notes | 3 | 4 | resource_notes | usuario |
| api/pipeline | 2 | 3 | resource_sections, resources | usuario |
| api/playground | 1 | 0 | ninguna (solo sesión) | usuario |
| api/practice | 2 | 2 | lesson_drills, resources | usuario |
| api/projects | 2 | 10 | concept_progress, concepts, mastery_history, project_concepts, project_progress, projects | usuario |
| api/proxy-pdf | 1 | 0 | ninguna (solo sesión) | usuario |
| api/quiz | 1 | 0 | ninguna (solo sesión) | usuario |
| api/resources | 3 | 19 | concept_progress, concepts, consumption_log, user_resource_concepts, user_resources, voice_sessions, voice_transcripts | usuario + admin |
| api/review | 8 | 25 | concept_cards, concept_progress, concepts, question_bank, resource_sections, review_schedule | usuario |
| api/self-explanation | 1 | 0 | ninguna (solo sesión) | usuario |
| api/user | 2 | 2 | token_usage, user_profiles | usuario |
| api/voice | 8 | 19 | concept_progress, concepts, consumption_log, learner_concept_memory, learner_evidence, lesson_drills, resource_sections, resources, user_resource_concepts, user_resources, voice_sessions | usuario + admin |
| api/webhooks | 2 | 9 | processed_lemonsqueezy_events, processed_stripe_events, user_profiles | usuario + admin |

Páginas de servidor con consultas: `learn/[resourceId]/page.tsx` (1), `learn/[resourceId]/feed/page.tsx` (5), `library/page.tsx` (10), `mi-sistema/page.tsx` (6), `review/page.tsx` (3), `evaluation/[evaluationId]/page.tsx` (2), `profile/page.tsx` (1), `resource/[resourceId]/page.tsx` (2), `resources/[id]/page.tsx` (2). Componentes: `components/header.tsx` (2).

La lista completa archivo por archivo, con tablas y operaciones, sale del productor del Anexo A. El reparto por frente está en la sección 5.

### 1.9 Código muerto que se borra en vez de migrarse

- Las 35 tablas de 1.2, las 3 RPC muertas de 1.3 y el bucket `source-documents`.
- En `TABLES`: `curricula`, `curriculumPhases`, `curriculumResources`, `sectionNotes`, `voiceToolCalls`.
- `scripts/tmp-run-pdf-pipeline.ts` (un script temporal, 10 consultas).
- `src/lib/voice/transcript-store.ts`: el camino de respaldo para "el índice único todavía no existe" y `isMissingSchema`. En Convex el esquema siempre está.
- `src/lib/db/helpers.ts`: `extractConceptName` y `extractConceptData` existen por la forma de los joins de PostgREST.
- `src/lib/lessons/drills.ts`: la caché de URL firmadas (las URL de Convex no vencen).
- Los comentarios y ramas "ausente hasta que se aplique la migración X" (`DrillRow.concept_id?`, `segments?`, `select('*')` defensivos).
- `e2e/supabase/`, `e2e/scripts/migrate.mjs` y el reporte `e2e/report/migrations.json`.

## 2. Investigación (fuentes de 2025 y 2026, leídas el 2026-12-07)

Regla usada: se para cuando tres fuentes dicen lo mismo o lo que falta no cambia la decisión. Para cada fuente: qué se adopta, se adapta o se rechaza.

### 2.1 Plataforma Convex

| Tema | Hecho | Fuente | Decisión |
|---|---|---|---|
| Esquema | `defineSchema` y `defineTable` con validadores `v.*`. El push falla si un documento no valida. Tipos `Doc` e `Id` generados. | docs.convex.dev/database/schemas | Adoptar: única fuente de verdad |
| Tope de documento | 1 MiB por documento, 8.192 elementos por array, 1.024 campos | docs.convex.dev/production/state/limits | Adoptar como restricción de diseño (3.6) |
| Tope de transacción | 16 MiB leídos y escritos, 32.000 documentos escaneados, 16.000 escritos, 1 s de código | misma | Adoptar: lotes en importación e ingesta |
| Índices | 32 por tabla, 16 campos. `withIndex` con igualdades y un rango. `.filter` escanea. | docs.convex.dev/database/reading-data/indexes | Adoptar: toda lectura por índice |
| Buenas prácticas | Validadores de argumentos y control de acceso en toda función pública. `.collect` solo en conjuntos chicos. Programar solo funciones internas. | docs.convex.dev/understanding/best-practices | Adoptar entero, con un test que lo vigila (6.2) |
| Paginación | `paginationOptsValidator` y `.paginate`. El cursor está atado a la consulta. | docs.convex.dev/database/pagination | Adoptar en transcripciones e historial |
| Acciones | Pueden hacer `fetch`. No se reintentan solas. 10 min en Node. | docs.convex.dev/functions/actions | Adaptar: las llamadas a modelos siguen en Next. Convex queda como base de datos. |
| Programadas y cron | `ctx.scheduler`, `crons.ts`. Una mutación programada corre exactamente una vez. | docs.convex.dev/scheduling | Rechazar por ahora: hoy no hay cron. Se anota como mejora posible para el digest de voz. |
| Archivos | `generateUploadUrl`, `storage.store` desde acciones, `storage.getUrl`. La URL no vence y es una credencial al portador. | docs.convex.dev/file-storage | Adoptar (3.5) |
| Búsqueda vectorial | Solo desde acciones | docs.convex.dev/search/vector-search | Rechazar: Jarre no usa vectores |
| Next App Router | `fetchQuery`, `fetchMutation` y `fetchAction` de `convex/nextjs` en componentes de servidor y rutas, con `{ token }`. Cliente HTTP sin estado: dos llamadas no garantizan el mismo estado de la base. "Beta". | docs.convex.dev/client/nextjs/app-router/server-rendering | Adoptar con una regla: una pantalla o ruta arma su lectura en una sola función de Convex |
| `preloadQuery` y reactividad | Mantiene reactividad tras hidratar, pero obliga a render dinámico y ata el componente a Convex | misma | Rechazar en esta migración: Jarre no tiene nada reactivo hoy (1.7). Se anota la puerta en 3.2. |
| Scripts de Node | `ConvexHttpClient`. `npx convex run` corre funciones internas. Llamar internas con la deploy key desde el cliente HTTP no está documentado. | docs.convex.dev/client/javascript/node, docs.convex.dev/cli | Adoptar la alternativa documentada: función pública con secreto de servidor (el patrón que ya usa la landing en `convex/serverWriteGuard.ts`) |
| Importar | `npx convex import` con JSONL o ZIP. Único camino para fijar `_id` y `_creationTime`, y el `_id` tiene que tener formato Convex: un UUID no sirve. Atómico salvo con `--append`. No corre triggers ni Zod. | docs.convex.dev/database/import-export/import | Adaptar: los UUID viven en el campo `id` (3.3). Se importa con mutaciones propias para poder repetir sin pisar (4.2) |
| Streaming (Airbyte, Fivetran) | Importar por Airbyte en todos los planes. Exportar por Fivetran solo en Pro. Beta. | docs.convex.dev/production/integrations/streaming-import-export | Rechazar: 18 MB no justifican otra pieza |
| Componente de migraciones | `@convex-dev/migrations`: por lotes, reanudable, con `dryRun` | github.com/get-convex/migrations | Adoptar para cambios de esquema después del corte. No hace falta para el corte. |
| Local | `npx convex deployment select local`: el backend corre como subproceso, guarda en `.convex/` y no gasta cuota. Beta. | docs.convex.dev/cli/local-deployments | Adoptar para integración y e2e |
| Tests | `convex-test` con vitest y `edge-runtime`. Es un mock: no aplica topes y no soporta cron. | docs.convex.dev/testing/convex-test | Adoptar para los tests de funciones |
| Deploy en Vercel | `npx convex deploy --cmd 'npm run build'` con `CONVEX_DEPLOY_KEY` de producción y de preview | docs.convex.dev/production/hosting/vercel | Adoptar |
| Self-hosting | El backend es de código abierto (FSL, Apache 2.0 a los dos años). Docker. `export` e `import` funcionan. | docs.convex.dev/self-hosting | Anotar como salida si Convex deja de servir |
| Versiones | `convex` 1.51.1 pide Node 22 o más. `convex-helpers` 0.1.138 acepta Zod 3.25 y 4. | registry.npmjs.org | Adoptar: subir `engines` y el CI de Node 20 a 22 en la fase 0 |

### 2.2 Precios y límites de Convex hoy

Fuente: convex.dev/pricing, convex.dev/pricing/faq, docs.convex.dev/production/state/limits.

| Recurso por mes | Free y Starter (incluido) | Exceso en Starter | Professional (25 USD por desarrollador) |
|---|---|---|---|
| Llamadas a funciones | 1 M | 2,20 USD por M | 25 M |
| Base de datos | 0,5 GB | 0,22 USD por GB | 50 GB |
| Database I/O | 1 GB | 0,22 USD por GB | 50 GB |
| Archivos | 1 GB | 0,033 USD por GB | 100 GB |
| Salida de datos (incluye servir archivos) | 1 GB | 0,132 USD por GB | 50 GB |
| Cómputo de acciones | 20 GB-hora | 0,33 USD por GB-hora | 250 GB-hora |
| Deployments | 40 | | 300 |

Hechos que deciden:

- **Las cuotas son por equipo, no por proyecto.** "Resource usage is measured per Convex team." Un segundo proyecto en el equipo de la landing comparte su Database I/O.
- **Free tiene topes duros.** Al pasarlos las funciones pueden devolver errores y los proyectos del equipo se desactivan. Starter tiene lo mismo incluido pero cobra el exceso en vez de cortar.
- Un equipo aparte tiene su propio plan y su propia medición. Que la cuota de un segundo equipo gratis esté aislada se deduce de la medición por equipo: ninguna página lo dice con esas palabras.
- Un hilo de la comunidad cita el error del panel "You cannot be an Admin of more than 2 free teams". No se pudo abrir la página: hay que mirarlo en el panel.
- Existen límites de uso por deployment con umbral de corte: sirven para que un proyecto no se coma la cuota del equipo.
- Los deployments locales no gastan cuota.
- Los backups periódicos y el dominio propio son de Professional.

Reporte crítico: en el issue 95 de `get-convex/convex-backend` (2025), 5 MB de datos produjeron 900 MB de lecturas en un mes por suscripciones a listas paginadas. Se adapta: Jarre no se suscribe a nada, y los campos grandes salen de los documentos que se listan (3.6).

### 2.3 Login: Convex Auth, Clerk y Better Auth

| Opción | Estado hoy | Contraseñas sin reset | Usuarios OAuth | Atadura | Fuente |
|---|---|---|---|---|---|
| Convex Auth v2 | Estable ("the current stable release"). Hecho sobre componentes. Next con `proxy.ts`. OAuth solo Apple, Google, GitHub y Discord. Email y contraseña vía el componente de Resend. | No documentado (solo verifica scrypt) | No documentado | Solo Convex. Los datos quedan en el deployment. | docs.convex.dev/auth/convex-auth |
| Convex Auth v1 | Solo parches de seguridad | Posible, sin documentar | Une por email verificado | Línea en retiro | labs.convex.dev/auth |
| Clerk | Integración oficial. Gratis hasta 50.000 usuarios. Importador oficial desde Supabase que conserva bcrypt. | Sí | Se re-une por email verificado | La más alta: los usuarios viven fuera | clerk.com/docs/guides/development/migrating/supabase |
| Better Auth (componente) | 0.13.1, sin 1.0, con cambios que rompen entre versiones. Guía de migración desde Supabase que escribe de Postgres a Postgres. | Sí en Better Auth. La importación al componente es trabajo propio. | Sí, por id de cuenta del proveedor | La más baja en la capa de login | labs.convex.dev/better-auth, better-auth.com/docs/guides/supabase-migration-guide |

Decisión: **Convex Auth v2 con Google.** Por qué:

- Lo que complica las otras opciones (conservar hashes bcrypt, re-unir cientos de cuentas) no existe acá: hay 2 usuarios, los dos tienen Google y el registro está cerrado.
- Es la opción sin otro proveedor ni otra cuenta, y la única estable de las tres que vive dentro de Convex.
- Clerk se rechaza: suma un proveedor y saca los usuarios de la base por un problema que Jarre no tiene.
- Better Auth se rechaza hoy: integración sin 1.0 y con versión fijada. Se anota como reemplazo posible, porque el login queda detrás de un puerto (3.2).
- La contraseña del dueño no se migra. Si la quiere conservar hace falta el componente de Resend y una cuenta de Resend. Es la decisión 2 de la sección 7.

**Confirmado en la fase 0 (2026-12-07, dueño: "solo Google, sin pantallas de contraseña; si Convex Auth v2 está flojo, Clerk").** Se volvió a mirar contra el paquete instalado (`@convex-dev/auth` 2.1.0, la v2 estable desde el 2026-11-12; pide `next ^16` y `convex ^1.48`) leyendo su código, no solo la documentación: trae el proxy para Next 16 (`@convex-dev/auth/ssr/nextjs`), Google como componente propio, cookies httpOnly, renovación del token en el proxy y ayudantes de test para `convex-test`. El flujo de Google se ejercitó contra el backend local (inicio del flujo, rechazo de un origen de retorno ajeno, sesión, cierre de sesión que corta al instante). No se encontró nada flojo para este uso, así que Clerk no hace falta: sumaría una cuenta del dueño y sacaría a los usuarios de la base. Lo que no se pudo ejercitar sin credenciales reales de Google es la vuelta desde Google en un navegador: queda en el recorrido del dueño (5.6, paso 3).

Cómo pasan los usuarios: se importan los 2 perfiles con su `id` de siempre y su email. En el primer ingreso con Google, `createUser` busca el perfil por email verificado y lo adopta. Un email que no está en la lista no puede crear usuario (`signIn` con lista permitida). Así la lista de cuentas permitidas se sigue cumpliendo y ningún dato de usuario cambia de dueño.

### 2.4 Migraciones reales

| Fuente | Qué hicieron | Decisión |
|---|---|---|
| Guía oficial "Migrating data from Postgres to Convex" (stack.convex.dev/migrate-data-postgres-to-convex) | Para pocos GB: `\copy` a JSONL e `import`. Conservar la clave vieja como campo con índice. Después, opcional, reescribir las referencias a `_id` y endurecer el esquema. | Adaptar: se conserva la clave vieja como clave de dominio definitiva y no se reescribe (3.3) |
| Jesse Peplinski, 2026-06-08 (jessepeplinski.com/blog/lessons-learned-migrating-from-supabase-to-convex) | Supabase entero a Convex por rebanadas con banderas. Un adaptador devolvía los documentos con la forma de la fila vieja: "The UI kept thinking in legacy IDs." Supabase intacto como respaldo. El login se movió aparte. | Adoptar: forma de fila vieja, Supabase intacto. Rechazar las rebanadas en producción: con varios cientos de usuarios tienen sentido, con uno no (4.1) |
| Peek, entrevista de Convex (stack.convex.dev/sherry-jiang-...) | Postgres a Convex en una semana y media. Corrieron los dos sistemas y compararon salidas antes de cambiar. | Adaptar: comparación fila por fila después de importar (4.4) |
| mazi, PR 7, 2026-10-25 (github.com/JosephStauber/mazi/pull/7) | Cada regla de RLS rehecha en un módulo `convex/lib/access.ts` que llama cada función pública. Validadores de retorno para no filtrar campos. | Adoptar: un solo módulo de acceso |
| "How hard is it to migrate away from Convex?" (stack.convex.dev) | Funciones y esquema se portan a Postgres sin drama. No se portan la reactividad, las transacciones implícitas ni los componentes. | Adoptar como límite honesto de "agnóstico" (3.2) |
| convex.sucks (de Convex) | Sin SQL, joins a mano, `.filter` escanea, sin analítica nativa, costos difíciles de estimar | Tener en cuenta: los conteos y sumas se guardan, no se calculan (3.6) |

No se encontró: una guía oficial "Supabase a Convex", ni un relato de primera mano con escritura doble, ni un post de un equipo que se fue de Convex.

### 2.5 Reemplazo de RLS

- "Authorization Best Practices" (stack.convex.dev/authorization): chequear en la función pública, compartir los chequeos con funciones a medida (`customQuery`, `customMutation`), verificar que los recursos nombrados en los argumentos son del usuario. RLS "should be a fallback".
- "Row Level Security" (stack.convex.dev/row-level-security): `wrapDatabaseReader` de convex-helpers. Por defecto permite las tablas sin regla.

Decisión: adoptar los chequeos por función con envoltorios. Rechazar el envoltorio de RLS: suma lecturas y esconde errores filtrando en silencio.

### 2.6 Capa de datos que no ata al backend

- Guía "Data Security" de Next (nextjs.org/docs/app/guides/data-security, actualizada el 2026-11-11): una capa de acceso a datos que corre solo en el servidor, chequea permisos y devuelve objetos mínimos. "Verify that database packages and environment variables are not imported outside the Data Access Layer." Adoptar.
- Playbook de capas para App Router (dev.to, 2025-10-13): reglas de lint que rompen el CI si alguien importa lo que no debe. Adaptar: se toma la regla de lint, no las cinco capas.
- Inyección de dependencias y arquitectura limpia en Next (dev.to, 2025-05-02): el propio autor avisa del exceso. Rechazar: un desarrollador, un adaptador.

### 2.7 Productos de aprendizaje comparables

- Anki (wiki de AnkiDroid, 2026-02-22): `revlog` es un registro de solo agregar con cada repaso. `cards` guarda el estado derivado.
- ts-fsrs v6: `scheduler.review()` devuelve la tarjeta nueva y una entrada de registro. "Save both."

Decisión: adaptar más adelante. Hoy Jarre guarda solo el estado (`review_schedule`). Sumar un registro de repasos es una mejora de producto, no parte de mover la base. Queda anotado fuera de alcance (sección 8).

## 3. Arquitectura de destino

### 3.1 Principios

1. **Una sola fuente de verdad para el esquema**: `convex/schema.ts`. Los tipos de fila salen de ahí. Nadie escribe a mano una interfaz de fila.
2. **La forma de la fila no cambia en esta migración.** Los documentos de Convex llevan los mismos nombres de campo que las columnas de hoy (`user_id`, `next_review_at`), el mismo `id` y las fechas como texto ISO en UTC. Razones:
   - Las 67 rutas devuelven hoy esas formas al navegador. Si no cambian, la interfaz no se toca.
   - Un solo nombre por dato desde la base hasta la pantalla. No hay capa de traducción que pueda mentir.
   - La verificación de la importación es una comparación exacta fila contra fila (4.4).
   - Los frentes quedan mecánicos y chicos.
   - Es lo que hizo la única migración real documentada (2.4).
   Lo que sí cambia está listado en 3.6 y son 6 cosas.
3. **Convex solo desde el servidor.** Hoy ningún componente de cliente consulta la base. Sigue así.
4. **Una lectura por pantalla o ruta.** El cliente HTTP no garantiza consistencia entre dos llamadas, y cada llamada es un viaje de red.
5. **El acceso se chequea adentro de Convex**, en cada función pública, con envoltorios comunes.
6. **Nada de legacy al final**: ni cliente de Supabase, ni `TABLES`, ni SQL, ni variables de entorno.

### 3.2 Capas y carpetas

```
convex/
  convex.config.ts      componentes (login) y variables de entorno tipadas
  schema.ts             une las tablas de convex/tables/
  tables/<dominio>.ts   defineTable y validadores de cada dominio
  lib/functions.ts      userQuery, userMutation, serviceQuery, serviceMutation, serviceAction
  lib/access.ts         las 6 reglas de acceso (3.4)
  lib/rows.ts           getRow, insertRow, patchRow, upsertRow, deleteRow, nowIso
  model/<nombre>.ts     escrituras que usan varios dominios (3.7)
  auth.ts, auth.config.ts, http.ts
  <dominio>.ts          funciones públicas de cada dominio

src/data/
  types.ts              Row<'tabla'>: el documento sin _id ni _creationTime
  ports/<dominio>.ts    la interfaz del dominio: funciones con nombre de caso de uso
  convex/client.ts      asUser(token) y asService(): los dos únicos que llaman a Convex
  convex/<dominio>.ts   el adaptador: implementa el puerto llamando a convex/<dominio>.ts
  index.ts              DataAccess = { account, content, files, review, ... }

src/auth/
  port.ts               los tipos: SessionUser, AuthSession, AuthActions
  convex.ts             la implementación con Convex Auth, lado servidor
  convex-client.tsx     la implementación, lado navegador (useAuth)
  server.ts, client.ts  lo que importa el resto (proxy, layout, rutas /auth; componentes)
  session.ts            getSession(): { user, data }. Reemplaza a lib/supabase/session.ts
  unmigrated.ts         el `supabase` que lanza "ruta sin migrar" (se borra en la limpieza)

src/data/errors.ts      DataError con el código que tiró la función (401, 403, 404, 400 en errorResponse)
src/data/testing/fake.ts  fakeData({ dominio: { metodo } }): DataAccess falso para tests de rutas
```

Reglas:

- Solo `src/data/convex/`, `src/auth/convex.ts` y `convex/` pueden importar `convex` o `@convex-dev/*`. Lo vigila `no-restricted-imports` de ESLint y un test.
- Rutas, páginas, librerías y scripts reciben `data: DataAccess`. `withAuth` entrega `{ data, user, params, byokKeys }`. `getSession()` entrega `{ user, data }`. Los scripts usan `dataForService()`.
- Un puerto expone casos de uso (`review.dueCards({ limit })`, `voice.appendTranscript(sessionId, rows)`), no un CRUD genérico. Cada método es una función de Convex.
- La lógica de dominio (FSRS, puntajes, llamadas a modelos) se queda en `src/lib/` y en las rutas. Convex guarda, lee y hace cumplir reglas. Excepción: lo que tiene que ser atómico (`awardXp`) vive en la mutación.
- `src/data/types.ts` es la única costura de tipos: `export type Row<T extends TableNames> = Omit<Doc<T>, '_id' | '_creationTime'>`. Es una importación de tipos y no llega al bundle.

**El límite honesto de "agnóstico"**: la interfaz, las rutas, las librerías y los scripts no saben que existe Convex. Para cambiar de backend se reescriben `convex/` y `src/data/convex/` contra los mismos puertos y se cambia una línea en `src/data/types.ts`. Las funciones de Convex en sí no son portables: eso no lo evita ninguna capa (2.4).

**La puerta a lo reactivo**: si más adelante una pantalla necesita datos en vivo (por ejemplo la transcripción de la charla), se agrega un hook de dominio en `src/data/live/` que por dentro usa `useQuery` de Convex. El componente sigue sin importar Convex. No entra en esta migración.

### 3.3 Claves: no se remapean

Los `id` de hoy (UUID, slugs y el `bigint` de `learner_evidence` pasado a texto) pasan a ser las claves de dominio definitivas: un campo `id` en cada documento, con índice `by_id_key`. El `_id` de Convex nunca sale de `convex/`.

Por qué no se sigue el paso final de la guía oficial (reescribir a `_id` y endurecer a `v.id`):

- `scripts/seed-lesson.ts` deriva UUID estables para que volver a cargar una lección actualice en su lugar. Con `_id` habría que mantener un mapa.
- Las URL (`/learn/<id>`, `/evaluation/<id>`), el estado guardado en el cliente (`learn_progress.section_state` por id de sección) y los tokens de escritura de voz llevan esos id.
- `convex import` no acepta un UUID como `_id`.
- La clave de dominio es lo que hace portable al dato.

Costo: se pierde el tipo `v.id('tabla')` en las referencias y cada lectura por clave pasa por un índice (un documento leído, igual que `db.get`). Las referencias se validan en las mutaciones (`getRow` falla si no existe).

Único remapeo real: la identidad del login apunta al perfil. Como quedó en la fase 0: la tabla de usuarios de Convex Auth **es** `user_profiles` (`usersTable`), así que la sesión guarda el `_id` del perfil y no hace falta el campo `auth_subject`. Lo que se agregó a `user_profiles` es `email` (en minúsculas, con índice `by_email`): con él `createUser` adopta el perfil en el primer ingreso con Google. **El frente M tiene que cargar `email` desde `auth.users` al importar los perfiles**; sin eso el dueño y el invitado no pueden entrar. El `id` del usuario sigue siendo su UUID de siempre, así que `user_id` no cambia en ninguna fila y la lista de permitidos sigue igual.

### 3.4 Control de acceso: de RLS a funciones

Toda función exportada en `convex/*.ts` se construye con uno de cinco envoltorios de `convex/lib/functions.ts` (hechos con `customQuery` y `customMutation` de convex-helpers). No existe ninguna función pública sin envoltorio: un test lo comprueba recorriendo `api`.

| Envoltorio | Quién puede llamar | Qué inyecta |
|---|---|---|
| `userQuery`, `userMutation` | Un usuario con sesión cuyo `id` está en `ALLOWED_USER_IDS` (variable de entorno de Convex) | `ctx.user` (`id`, `email`) |
| `serviceQuery`, `serviceMutation`, `serviceAction` | El servidor de Next y los scripts, con `JARRE_SERVICE_KEY` comparado en tiempo constante contra la variable de Convex | Nada. Si actúa por un usuario recibe `user_id` como argumento. |

Reemplazo de cada familia de 1.4, en `convex/lib/access.ts`:

| Familia | Regla de Convex |
|---|---|
| A. Fila propia | `ownRows`: se lee por el índice `by_user` con `ctx.user.id`. Al insertar, `user_id` sale de `ctx.user`, nunca de los argumentos. Al modificar o borrar, `assertOwner(row, ctx.user)`. Las operaciones que hoy no tienen política (por ejemplo DELETE en `concept_progress`) no tienen función. |
| B. Por el padre | `ownsParent`: se carga el padre con `getRow` y se aplica `assertOwner` antes de leer o escribir al hijo |
| C. Contenido | `contentRead`: cualquier `userQuery`. Las escrituras existen solo como `serviceMutation`. |
| D. Recurso base o propio | `canReadResource(row, user)`: `created_by == null || created_by === user.id`. Las listas leen dos rangos de índice: base y propios. |
| E. Solo servicio | La función existe solo como `serviceMutation` o `serviceQuery` |
| F. Lectura propia | `userQuery` con `ownRows`. La escritura es `serviceMutation`. |

- `anon` sin privilegios pasa a ser: no hay funciones sin envoltorio.
- La política de `storage.objects` pasa a ser: las URL de audio se entregan solo desde un `userQuery`.
- El mapa política por política (una fila por política vigente, con la función que la reemplaza y el test que la cubre) se escribe en la fase 0 como `docs/plan/2026-12-07-mapa-rls.md`, a partir de la salida de `rls_audit.sql`. Cada frente marca las suyas. El corte no pasa con una fila sin marcar.

Caminos que hoy usan el cliente admin y cómo quedan:

| Camino | Autenticación hoy | En Convex |
|---|---|---|
| Ingesta de transcripciones, cierre de sesión de voz y eventos | Token de escritura por sesión que verifica Next | Next lo sigue verificando y llama a un `serviceMutation` |
| Webhooks de Stripe y LemonSqueezy | Firma del proveedor que verifica Next | Igual, `serviceMutation` |
| Uso de tokens, límites, traducciones, pipeline | Servidor | `serviceMutation` y `serviceQuery` |
| Scripts (`seed-lesson` y demás) | Clave secreta de Supabase | `dataForService()` con `JARRE_SERVICE_KEY` |

### 3.5 Archivos

Decisión: almacenamiento de Convex, detrás del puerto `files`.

- Tabla `lesson_audio`: `path` (la misma ruta de hoy, que sigue siendo `lesson_drills.audio_path`), `storage_id`, `sha256`, `bytes`, `content_type`. Índice por `path`.
- Subir (`seed-lesson`): `files.uploadAudio(path, bytes, sha256)`. Si el `sha256` ya está, no sube. Pide una URL de subida, manda el archivo y registra.
- Servir: `files.audioUrls(paths)` devuelve `storage.getUrl`.
- Cambio de comportamiento, aceptado: hoy la URL vence a los 3 días. La de Convex no vence y quien la tiene puede leer. Son audios de lecciones, no datos personales. A cambio la URL es estable: el navegador cachea y se borra la caché de firmas del servidor.
- Por qué no R2: daría URL que vencen, pero suma un proveedor y una cuenta más para proteger contenido que no es sensible. El puerto `files` deja cambiarlo sin tocar nada más.
- Las salidas de etapa del pipeline (hasta 4,1 MB) van a archivos, una por etapa (3.6).

### 3.6 Lo que sí cambia de forma (6 cosas, todas por límites o costo de Convex)

Convex siempre lee el documento entero y cobra por byte leído. No hay `select` de columnas ni funciones de agregado.

1. **`resources` se parte**: `interview` y `activate_data` van a `resource_bodies` (`resource_id`, `interview`, `activate_data`). Listar los 350 recursos deja de leer 1,2 MB. El adaptador los une cuando el puerto pide el recurso completo.
2. **`user_resources` se parte**: `raw_content` va a `user_resource_bodies`.
3. **`pipeline_jobs.stage_outputs` sale del documento**: tabla `pipeline_stage_outputs` (`job_id`, `stage`, `storage_id`) con el JSON en archivos.
4. **`inline_quizzes` y `video_segments` ganan `resource_id`**: hoy se filtran con un join por `resource_sections`. Sin joins, el campo se guarda (lo llena el seed y la importación) y tiene índice.
5. **`lesson_content_version` pasa a ser un campo**: `resources.content_version`, un contador que sube en toda mutación de servicio que escribe contenido de esa lección (`model/content.ts`). Leer la versión es leer un documento. La caché en memoria de `lesson-content.ts` se conserva.
6. **Conteos y sumas guardados**:
   - `review_stats` (una fila por usuario): tarjetas totales y otros totales que hoy salen de `count: 'exact'`. El "pendientes ahora" se lee por el índice `by_user_due` con tope (`take(100)`, se muestra "99+").
   - `usage_daily` (`user_id`, `day`, `category`, `tokens`) y `voice_daily` (`user_id`, `day`, `seconds`): los límites de `rate-limit.ts` dejan de sumar filas.
   - Se actualizan en la misma mutación que escribe el dato de base. La importación los calcula.

Hay 18 usos de `count: 'exact'` hoy. Cada frente decide caso por caso entre índice con tope y fila de totales, con esta regla: si corre en cada carga de página, fila de totales.

Lo que no cambia aunque Convex lo haría distinto: nombres en snake_case, fechas en texto ISO (siempre `toISOString()`: ordenan bien como texto y sirven de rango de índice), `mastery_level` como texto `'0'` a `'4'`, enums como uniones de literales con los mismos valores.

### 3.7 Escrituras compartidas entre dominios (se implementan en la fase 0)

Son funciones de TypeScript que reciben `ctx` de una mutación. Las usan varios frentes. Sus firmas no cambian después de la fase 0.

| Ayudante (`convex/model/`) | Qué hace | Quién lo usa |
|---|---|---|
| `xp.awardXp(ctx, user_id, amount, source, source_id)` | El `award_xp` de hoy, atómico | Progreso, Repaso, Voz |
| `mastery.setConceptLevel(ctx, user_id, concept_id, level, trigger)` | Escribe `concept_progress` y `mastery_history` | Progreso, Repaso, Voz, Contenido (seed) |
| `review.enrollCards(ctx, user_id, card_ids)` | Inscribe tarjetas en `review_schedule` y actualiza `review_stats` | Repaso, Contenido (seed) |
| `usage.recordTokens(ctx, user_id, category, tokens)` | `token_usage` y `usage_daily` | Cuenta y cualquier ruta que gasta |
| `consumption.log(ctx, user_id, event)` | `consumption_log` | Progreso, Voz, Recursos propios |
| `content.bumpVersion(ctx, resource_id)` | Sube `content_version` | Contenido (seed), Recursos propios (pipeline), traducciones |

Las lecturas no necesitan contrato: cualquier función de un frente puede leer cualquier tabla por su índice aplicando la regla de acceso de esa tabla.

### 3.8 Qué se borra al final

- Paquetes: `@supabase/ssr`, `@supabase/supabase-js`.
- Carpetas y archivos: `src/lib/supabase/`, `src/lib/db/` (`tables.ts`, `helpers.ts`, `queries/`, `token-usage.ts`), `supabase/` (116 migraciones y `checks/`), `e2e/supabase/`, `e2e/scripts/migrate.mjs`, `src/app/auth/callback/`, y las páginas de contraseña si el dueño elige solo Google.
- Variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, en `.env.example`, `.env.local`, Vercel y el CI.
- `next.config.ts`: el origen de Supabase en la CSP. Entra el de Convex (`*.convex.cloud` para archivos).
- `CLAUDE.md`, `README.md` y `docs/ARCHITECTURE.md`: toda mención a Supabase, RLS y migraciones SQL.
- Lo muerto de 1.9.
- Chequeo final: `grep -ri supabase` sobre el repo devuelve solo este plan y el historial.

### 3.9 Modo abierto: sin login, quien abre el link es el dueño

Dueño, 2026-12-07: "no hagamos login te dije, dejémoslo libre con el link, no pasa nada por el momento". Un interruptor, `JARRE_AUTH_MODE` (`src/lib/auth-mode.ts`): sin definir o `open` es el modo abierto; `google` es el login de 3.x tal cual; cualquier otro valor se lee como `google`, así un error de tipeo cierra en vez de abrir. Va en Vercel y en Convex con el mismo valor.

**Qué cambia y qué no.** El modelo por usuario queda intacto: ninguna regla de `userQuery`/`userMutation` cambió, y toda función sigue leyendo la identidad de la sesión. Lo único distinto es cómo aparece la sesión:

1. Un pedido de página sin sesión llega al proxy (`src/auth/convex.ts`, `authProxy`). En modo abierto el servidor de Next llama a `auth.signInAsOwner({ secret })` de Convex con `JARRE_OPEN_SIGNIN_SECRET`.
2. `convex/auth.ts` `signInAsOwner` falla salvo que el deployment esté en modo abierto y el secreto coincida (comparación en tiempo constante, 32 caracteres como mínimo). No recibe ningún usuario: abre la sesión del perfil cuyo `id` es `JARRE_OWNER_ID` del deployment, que además tiene que estar en la lista permitida. Termina en `_internal_dangerous_signIn` del componente de auth, la misma mutación en la que termina un login de Google.
3. El proxy escribe las dos cookies de Convex Auth (`__convexAuthJWT`, `__convexAuthRefreshToken`, httpOnly) en la respuesta y sirve la página en ese mismo pedido. De ahí en más es una sesión común: se renueva sola, dura 30 días.

Por qué así y no otra cosa (leído en `@convex-dev/auth` 2.1.0 instalado): `bindMethod`, lo que usa la librería para sus proveedores, está marcado `@internal` y no tiene tipos públicos; un proveedor de usuario y contraseña suma un componente y una tabla para guardar un secreto que ya es una variable. `_internal_dangerous_signIn` está en la API tipada del componente y ya la usan `tests/convex/harness.ts` y el arnés e2e.

**Límites puestos a propósito.**

- La sesión solo se abre en un GET o HEAD de una página: nunca en `/api/`, `/auth/`, `/_next/`, ni en un prefetch (`opensSession` en `src/auth/open-mode.ts`). Un POST de otro sitio sin cookies no actúa como el dueño, y un script que le pega a la API sin sesión recibe 401 como siempre.
- El secreto vive solo en el servidor (variable sin `NEXT_PUBLIC_`, leída en el proxy) y nunca se escribe en un log. `signInAsOwner` no está en la lista de lo que `/auth/signin` reenvía desde el navegador.
- Si falta el secreto, o Convex lo rechaza, la página contesta 503 en texto plano. No redirige a un login que no existe.
- `/login` y `/signup` llevan al inicio (la regla de siempre: con sesión, esas rutas redirigen). No se muestra "Salir".
- Sesiones: el componente guarda a lo sumo 100 por usuario y echa la menos usada. Un navegador sin cookies que recarga suma sesiones hasta ese tope y no más.

**Lo que el modo abierto expone, sin vueltas.** Cualquiera que tenga la URL:

- ve y edita todo lo del dueño: progreso, notas, anotaciones, recursos propios, transcripciones de voz, el email del perfil;
- gasta sus claves de DeepSeek y Gemini hasta el tope diario por usuario (`src/lib/api/rate-limit.ts`: 3.000.000 de tokens, 150 sesiones de voz y 4 horas de voz por 24 horas, 60 pedidos de LLM por minuto). Los topes siguen valiendo porque todos son el mismo usuario: un extraño puede agotarle el día, no más que eso;
- la cuenta invitada deja de existir como cuenta aparte: quien entra es el dueño.

No hay nada que lo frene más que no conocer el link (`robots` y el login de Vercel no cuentan). Vuelve a cerrarse con `JARRE_AUTH_MODE=google` en Vercel y en Convex, las dos variables de Google reales y un redeploy; las sesiones abiertas se cortan borrando las filas de sesión del componente o esperando su vencimiento.

**Las variables de Google en modo abierto.** El encargo pedía que `convex.config.ts` no las exija. Medido con convex 1.51.1: declararlas opcionales hace fallar el push con `Component authGoogle env var "CLIENT_ID" is required, but parent env var AUTH_GOOGLE_CLIENT_ID is optional`. Mientras el componente de Google esté montado tienen que existir. Quedan requeridas y, en modo abierto, `scripts/cutover.mjs` les pone el valor `unused-in-open-mode` si no están (nunca pisa un valor real). Nadie las lee en ese modo. Sacar el componente según el modo no se puede: la lista de componentes es estática.

Tests: `tests/convex/auth.test.ts` (secreto mal, casi igual, ausente o corto; modo `google` o desconocido; no se puede nombrar otro usuario; sin dueño, sin perfil o fuera de la lista), `src/auth/__tests__/open-mode.test.ts`, `src/__tests__/proxy.test.ts`, y en e2e `auth.setup.ts` ("open mode: no session lands signed in as the owner").

## 4. Migración de datos

### 4.1 Estrategia: un solo corte

- Se rechaza migrar por dominio en producción: una evaluación escribe en 10 tablas de 4 dominios, y con los datos partidos entre dos bases cada pantalla compuesta necesitaría las dos. Con un usuario real no hay nada que proteger con rebanadas.
- Se rechaza la escritura doble: duplica el código de escritura para borrarlo después.
- Se importa todo de una vez con un script que se puede repetir. El dueño no usa Jarre durante la ventana.

### 4.2 El script

`scripts/migrate/` (frente M, sección 5). Tres comandos:

```
npx tsx scripts/migrate/export.ts --out <carpeta>       lee Supabase, escribe JSONL y descarga archivos
npx tsx scripts/migrate/import.ts --from <carpeta> [--dry-run] [--only tabla]
npx tsx scripts/migrate/verify.ts --from <carpeta>      compara Convex contra el export
```

- **Exportar** (solo lectura sobre Supabase): las 41 tablas por la API con la clave secreta, paginando de a 1.000; los 2 usuarios por la API de administración de Auth (`id`, email, proveedores; sin hashes); los 441 audios con su `sha256`. Escribe un `manifest.json` con conteos y hashes. La carpeta va fuera del repo.
- **Transformar** (función pura por tabla, con tests):
  - Fechas a `toISOString()`. `date` a `YYYY-MM-DD`. `bigint` a texto.
  - `null` de Postgres: se omite el campo si el validador es `v.optional`, o se guarda `null` si es `v.union(..., v.null())`. Regla del esquema: una columna nullable de hoy es `v.union(T, v.null())`, para que la fila que ve el código sea idéntica.
  - Los 6 cambios de 3.6: partir `resources` y `user_resources`, sacar `stage_outputs`, llenar `resource_id` en quizzes y segmentos, `content_version = 1`, calcular `review_stats`, `usage_daily` y `voice_daily`.
  - `pipeline_jobs`: los 5 trabajos en `processing` pasan a `failed` con el error "interrumpido antes de la migración". Las `stage_outputs` históricas no se importan (decisión 3).
  - Usuarios: 2 perfiles con `id`, `email` y `auth_subject` vacío. El invitado no tiene fila en `user_profiles`: se crea con los valores por defecto de `handle_new_user`.
- **Importar**: por la mutación interna `migrate.upsertBatch(table, rows)` (llamada con la clave de administración del deployment, como `npx convex run`: `CONVEX_DEPLOY_KEY` en la nube, `CONVEX_ADMIN_KEY` en el backend local; la clave de servicio no la alcanza), en lotes de 200 filas (menos para filas grandes, tope de 4 MiB por lote). Cada fila se escribe con `upsertRow` por `id`: correrlo dos veces da el mismo resultado. Orden por dependencias: usuarios, contenido, progreso, repaso, evaluaciones, voz, notas, recursos propios, cuenta. Archivos: `files.uploadAudio` salta los que ya están por `sha256`.
- **`--dry-run`**: transforma y valida cada fila contra el validador del esquema sin escribir. Informa filas por tabla, filas que no validan (con su `id` y el campo) y bytes por lote.
- Se usa `upsertBatch` y no `npx convex import` porque el import oficial reemplaza la tabla o falla si tiene datos: no sirve para repetir ni para una segunda pasada con lo nuevo. Queda como alternativa para la primera carga si `upsertBatch` resultara lento (32.559 transcripciones son unos 165 lotes).
- `convex/migrate.ts` (`upsertBatch`, `deleteKeys`, `dump`, `generateUploadUrl`, `recordAudio`) son funciones internas: ningún cliente las llama desde afuera, tampoco con `JARRE_SERVICE_KEY`; solo la clave de administración, que ya puede todo. Así una clave de servicio filtrada no lee ni sobrescribe tablas enteras. El módulo se borra en la limpieza.

### 4.3 Costo de la importación

Unos 18 MB de documentos más índices y 181,6 MB de archivos. Entra holgado en lo incluido de un mes (1 GB de I/O). Subir archivos no cuenta como salida. Los ensayos se hacen contra el deployment local, que no gasta cuota.

### 4.4 Verificación

`verify.ts` falla con código distinto de cero si algo no coincide:

1. **Conteos**: filas por tabla en Convex igual a `manifest.json`, para las 41 tablas más las derivadas.
2. **Igualdad fila por fila**: para todas las tablas menos `voice_transcripts`, cada fila de Convex (sin `_id` ni `_creationTime`) es igual a la fila transformada. Para `voice_transcripts`, conteo por sesión y hash del texto concatenado por sesión.
3. **Referencias**: cada clave foránea de 1.1 apunta a un `id` que existe.
4. **Archivos**: 441 entradas en `lesson_audio`, cada una con el `sha256` del original, y cada `lesson_drills.audio_path` no nulo (417) tiene su entrada.
5. **Derivados**: `review_stats`, `usage_daily` y `voice_daily` recalculados desde las filas base dan lo mismo.
6. **Muestras que mira el dueño** (sección 6.4): racha y XP del perfil, cantidad de tarjetas pendientes, una lección con su progreso, la última sesión de voz con su transcripción.

### 4.5 Orden del corte

Antes del día:

1. Ensayo completo en local: exportar de producción, importar al deployment local, `verify` en verde, recorrido e2e en verde.
2. Ensayo en el deployment de producción de Convex todavía sin tráfico: importar, `verify` en verde. Se anota cuánto tardó.
3. El dueño agrega la URL de retorno de Convex al cliente OAuth de Google y carga las variables en Convex y en Vercel (lista en 5.6).

El día (ventana estimada: 1 hora, sin uso de Jarre):

1. Congelar: el dueño no usa Jarre. Se despliega en Vercel una variable `JARRE_MAINTENANCE=1` que hace que `proxy.ts` de la versión de Supabase muestre "en mantenimiento".
2. Exportar de Supabase.
3. Importar a Convex producción (repetible: solo cambia lo nuevo desde el ensayo).
4. `verify` en verde. Después de esto nadie vuelve a llamar a `convex/migrate.ts`: ya es interno, y la clave de administración usada para importar no queda en ninguna máquina más que en Vercel (`CONVEX_DEPLOY_KEY`). Si hay que repetir la importación, se vuelve a pasar la clave a mano.
5. Fusionar la rama de integración a `main` y desplegar (el dueño hace el push).
6. El dueño entra con Google: `createUser` adopta su perfil.
7. Recorrido de aceptación de 6.4.
8. Si todo pasa, se quita el mantenimiento. Si no, vuelta atrás.

### 4.6 Vuelta atrás y Supabase como respaldo

- **Vuelta atrás** (hasta el paso 8): "Instant Rollback" de Vercel al deployment anterior, que habla con Supabase, y quitar `JARRE_MAINTENANCE`. Supabase no recibió ninguna escritura, así que no se pierde nada.
- **Después del paso 8**: volver a Supabase pierde lo escrito en Convex desde el corte. No se construye una exportación inversa: con un usuario y sin plazo, el camino ante un problema es arreglar hacia adelante. Por eso el recorrido de aceptación va antes de abrir.
- **Supabase queda** tal cual, sin escrituras (ninguna versión desplegada lo llama), hasta que el dueño decida borrarlo. Las variables de Supabase se quitan de Vercel recién en la limpieza, una semana después del corte.
- **Antes de borrarlo** (paso del dueño, necesita la contraseña de la base): `pg_dump` completo (incluye `auth` y las 35 tablas muertas), descarga de los dos buckets, y la carpeta del export. Todo a la carpeta de archivo que él elija.

### 4.7 Runbook del corte (`scripts/cutover.mjs`)

Un comando repetible hace 4.5 contra el deployment de **producción** del proyecto `jarre` de Convex (equipo `jarre`). No crea ni carga ningún secreto y no toca Vercel: lista nombres, nunca valores, y todo lo que imprime un proceso hijo pasa por un filtro que tapa los valores secretos que recibió. Pasos, en orden, cada uno frena la corrida si falla:

| Paso | Qué hace |
|---|---|
| `project` | Resuelve el deployment de producción (`jarre:jarre:prod`), rechaza cualquier otro destino y el de la landing, y exige `--confirm-deployment <nombre>` antes de escribir |
| `env` | Variables no secretas de Convex: `SITE_URL` (`https://jarre.vercel.app`, el único dominio de producción del proyecto de Vercel, leído el 2026-12-07 con el MCP de Vercel), `JARRE_AUTH_MODE`, `JARRE_OWNER_ID`, y los dos valores de relleno de Google (3.9) |
| `secrets` | Mira por nombre que cada secreto esté en Convex, en Vercel y en el proceso. Si falta uno, sale con código 3 y la lista |
| `deploy` | `npx convex deploy` (esquema y funciones) |
| `export` | `scripts/migrate/export.ts`, solo lectura, a `~/jarre-cutover/export-<hora UTC>` |
| `import` | Ensayo en seco y después `import.ts --write --cloud` |
| `verify` | `verify.ts`, y que el perfil del dueño exista |
| `vercel` | Imprime qué variables cambian en Vercel |

`env` y `secrets` van antes de `deploy`, no después como en el encargo: Convex rechaza un push si falta una variable que `convex.config.ts` declara requerida. `--from <paso>` y `--only <paso>` retoman; `--from-export <carpeta>` reusa un export; `--prune` borra de Convex lo que el export no trae y solo se usa antes de que la app corra sobre Convex; `--dry-run` imprime sin llamar a nada. Códigos de salida: 0 hecho, 1 falló un paso, 2 uso o destino rechazado, 3 falta algo.

Probado: `scripts/cutover.test.ts` (16 tests: argumentos, destino, secretos por nombre, filtro, lo que carga y lo que imprime), `--dry-run`, y contra un backend local descartable las tres llamadas al CLI que usa (`env set --from-file --force`, `env set NOMBRE` con el valor por stdin, `run --inline-query`). Contra `jarre:jarre:dev` solo se leyó la URL. **Nunca se corrió contra producción**: el primer uso real es del dueño.

#### Secretos: los carga el dueño

Cada comando genera el valor, lo carga y no lo muestra. Se pegan tal cual; corren desde el worktree de la rama `convex` (que tiene el CLI de Convex) y le hablan a Vercel por la carpeta del repo, que es la que está enlazada. `vercel env add` leyendo el valor por stdin es lo que documenta Vercel; no lo corrió ningún agente.

0. Una sola vez, si el proyecto todavía no tiene deployment de producción:

```
cd ~/Desktop/_projects/jarre-wt/fase0 && npx convex deployment create --type prod --default
```

1. `JARRE_SERVICE_KEY` (Convex y Vercel, el mismo valor): lo que el servidor de Next presenta a las funciones de servicio.

```
( S="$(openssl rand -hex 32)"; cd ~/Desktop/_projects/jarre-wt/fase0 && printf %s "$S" | npx convex env set JARRE_SERVICE_KEY --deployment jarre:jarre:prod && printf %s "$S" | vercel env add JARRE_SERVICE_KEY production --sensitive --force --cwd ~/Desktop/_projects/jarre )
```

2. `JARRE_OPEN_SIGNIN_SECRET` (Convex y Vercel, el mismo valor): el del modo abierto (3.9).

```
( S="$(openssl rand -hex 32)"; cd ~/Desktop/_projects/jarre-wt/fase0 && printf %s "$S" | npx convex env set JARRE_OPEN_SIGNIN_SECRET --deployment jarre:jarre:prod && printf %s "$S" | vercel env add JARRE_OPEN_SIGNIN_SECRET production --sensitive --force --cwd ~/Desktop/_projects/jarre )
```

3. `VOICE_SESSION_TOKEN_SECRET` (solo Vercel): firma el token de escritura de voz, que hoy cae a `SUPABASE_SECRET_KEY`.

```
openssl rand -hex 32 | tr -d '\n' | vercel env add VOICE_SESSION_TOKEN_SECRET production --sensitive --force --cwd ~/Desktop/_projects/jarre
```

4. La clave de deploy de producción de Convex (para `deploy`, `import` y `verify`): queda en un archivo fuera del repo, sin imprimirse. La otra forma es el dashboard: Settings del deployment de producción, "Deploy Keys", y pegarla a mano en ese archivo como `CONVEX_DEPLOY_KEY=...`.

```
mkdir -p ~/jarre-cutover && chmod 700 ~/jarre-cutover && cd ~/Desktop/_projects/jarre-wt/fase0 && npx convex deployment token create cutover --deployment jarre:jarre:prod --save-env ~/jarre-cutover/deploy.env && chmod 600 ~/jarre-cutover/deploy.env
```

5. `NEXT_PUBLIC_SUPABASE_URL` y `SUPABASE_SECRET_KEY` (para `export`): ya están en `~/Desktop/_projects/jarre/.env.local`; no hay que crear nada.

No hacen falta para el corte: `AUTH_GOOGLE_CLIENT_ID` y `AUTH_GOOGLE_CLIENT_SECRET` reales (solo si se vuelve a `google`), ni `CONVEX_DEPLOY_KEY` en Vercel (solo si el build de Vercel pasa a desplegar Convex). `DEEPSEEK_API_KEY`, `GEMINI_API_KEY` y `DEEPL_API_KEY` ya están en Vercel y no se tocan.

#### El comando

`<uuid>` es el `id` del dueño en `user_profiles` (el primero de `DEFAULT_ALLOWED_USER_IDS` en `src/lib/api/allow-list.ts`). La primera corrida muestra el nombre del deployment de producción y frena sin escribir nada; la segunda lleva ese nombre.

```
cd ~/Desktop/_projects/jarre-wt/fase0 && node --env-file=$HOME/Desktop/_projects/jarre/.env.local --env-file=$HOME/jarre-cutover/deploy.env scripts/cutover.mjs --owner-id <uuid>
cd ~/Desktop/_projects/jarre-wt/fase0 && node --env-file=$HOME/Desktop/_projects/jarre/.env.local --env-file=$HOME/jarre-cutover/deploy.env scripts/cutover.mjs --owner-id <uuid> --confirm-deployment <nombre>
```

Sirve como ensayo (4.5, "antes del día", paso 2) y como corte: es el mismo comando. El día del corte, si el ensayo ya importó y en Supabase se borró algo desde entonces, `verify` lo marca; se repite con `--from export --prune`.

#### Después, en Vercel (el dueño)

1. `NEXT_PUBLIC_CONVEX_URL` de producción con la URL que imprime el último paso: `vercel env add NEXT_PUBLIC_CONVEX_URL production --value <URL> --force --cwd ~/Desktop/_projects/jarre`.
2. `JARRE_AUTH_MODE` no hace falta: sin definir es `open`.
3. Fusionar `convex` a `main` y hacer el push: ese deploy es el que toma las variables nuevas.
4. Abrir `https://jarre.vercel.app` en una ventana privada: tiene que entrar sin login. Recorrido de 6.4.
5. Borrar `~/jarre-cutover/deploy.env` cuando `verify` quedó en verde (y la clave `cutover` en el dashboard). La carpeta del export queda como parte del archivo de 4.6.
6. Las variables de Supabase se quitan de Vercel en la limpieza, no ahora: la vuelta atrás las necesita.

## 5. Reparto del trabajo en paralelo

### 5.1 Reglas para todos los frentes

- Todo sale de la rama `convex`, que se crea desde `main` al empezar la fase 0. Cada frente trabaja en su worktree y su rama (`convex-<frente>`). Nadie trabaja en `main`.
- **El contrato de las 67 rutas está congelado**: misma URL, mismo método, misma entrada, misma salida JSON. Los componentes de cliente no se tocan.
- **Cada archivo tiene un solo dueño** (tablas de 5.3 y 5.4). Si un frente necesita un cambio en un archivo ajeno, lo pide al orquestador.
- **Los archivos compartidos se terminan en la fase 0** y después no los edita ningún frente: `convex/schema.ts`, `convex/tables/*`, `convex/lib/*`, `convex/model/*`, `src/data/index.ts`, `src/data/types.ts`, `src/data/convex/client.ts`, `src/auth/*`, `src/lib/api/middleware.ts`, `package.json`, `vitest.config.*`, `eslint.config.*`. Si a un frente le falta un índice o un campo, lo pide. El orquestador lo agrega en `convex` y los frentes hacen rebase.
- **Los frentes no levantan backend ni navegador.** Prueban con `convex-test` y con puertos falsos (6.1). El backend local y el e2e son de la integración, de a uno, con el candado de trabajo pesado.
- **Nadie hace deploy a ningún deployment de Convex en la nube** salvo el orquestador. Nadie toca el deployment de la landing (`accurate-dove-622`) ni su carpeta.
- Sin push, sin PR: commits locales con lista explícita de rutas. El dueño empuja.
- Durante los frentes, `ctx.supabase` sigue existiendo en el tipo de `withAuth` como un objeto que lanza "ruta sin migrar" al usarse. Así el repo compila siempre y cada ruta sin convertir falla con un mensaje claro. El progreso se mide con `node scripts/migrate/progress.mjs`: cuenta los `.from(` y `.rpc(` que quedan por frente. Empieza en 370 y el corte exige 0.

**Choque con el otro agente y con cambios ajenos**:

- Hay un agente editando la interfaz de voz: `src/components/ai-orb/`, `src/components/voice/`, `src/components/practice/interview-mode.tsx`, `src/components/resources/DiscussWithTutorButton.tsx`, `src/app/dev/orb-preview/`. Ningún frente toca `src/components/` (salvo `header.tsx` y `logout-button.tsx`, que no están en esa lista). Esos archivos no consultan la base (medido), y el contrato de rutas congelado es lo que los aísla.
- El frente Voz es dueño del lado servidor (`src/app/api/voice/`, `src/lib/voice/session-digest.ts`, `transcript-store.ts`). No toca `src/components/voice/use-voice-session.ts` ni ningún otro hook.
- En el árbol de trabajo hay cambios sin commitear que no son de esta migración: los archivos de arriba, `src/lib/pdf/source-policy.ts`, `src/lib/pipeline/stages/resolve-pdf.ts`, `src/lib/pipeline/fetch/` (sin seguimiento), `AGENTS.md`, `docs/feed-mode/` y dos documentos de `docs/research/`. No se tocan, no se commitean, no se descartan. La rama `convex` se crea con `git worktree add` desde `main`, no en la carpeta principal, para no arrastrarlos. Ninguno de esos archivos consulta la base.
- Antes de integrar, el orquestador trae `main` a `convex`. Los choques esperables son solo en rutas y librerías de servidor que alguien haya tocado en `main` mientras tanto.

### 5.2 Fase 0: va primero y sola

Tamaño: grande. Un agente, el mejor. Nada más arranca hasta que esté commiteada en `convex`.

Entrega:

1. **Proyecto Convex**: `convex/` creado, `convex` 1.51 o superior, `convex-helpers`, `convex-test`, `@edge-runtime/vm`. Node 22 en `engines` y en el CI. Deployment local seleccionado por defecto. El equipo y el proyecto en la nube los crea el dueño (5.6).
2. **Esquema completo**: `convex/tables/*.ts` con las 41 tablas, las 7 nuevas de 3.5 y 3.6 (`resource_bodies`, `user_resource_bodies`, `pipeline_stage_outputs`, `lesson_audio`, `review_stats`, `usage_daily`, `voice_daily`) y los índices. Los índices salen de dos listas: los 69 de las migraciones y cada `.eq`, `.in`, `.order` y `.gte` de las 368 consultas. Todo índice lleva al lado el archivo que lo necesita.
3. **`convex/lib/`**: `functions.ts`, `access.ts`, `rows.ts`, con tests.
4. **`convex/model/`**: los 6 ayudantes de 3.7, con tests (`awardXp` con los casos de racha, día nuevo, nivel y meta diaria del SQL de hoy).
5. **Login**: Convex Auth v2 con Google, `proxy.ts` (mismas redirecciones que hoy: `/signup` cerrado, lista de permitidos, `/evaluate` protegido, las 3 rutas de voz que pasan de largo), `src/auth/`, `createUser` que adopta el perfil por email, las páginas de `(auth)`, `logout-button.tsx`, `layout.tsx`, `page.tsx`.
6. **Capa de datos**: `src/data/` con `client.ts`, `index.ts`, `types.ts`, y un archivo de puerto y uno de adaptador por dominio creados vacíos (cada frente llena los suyos). El dominio `account` va completo: `profile()`, `language()`, `setLanguage()`, que usan casi todos.
7. **`withAuth` y `getSession`** entregan `data` y el `supabase` que lanza.
8. **Arnés de pruebas**: configuración de vitest con dos proyectos (el de hoy y `convex` con `edge-runtime`), `tests/convex/harness.ts` (crea `convexTest` con el esquema, un usuario permitido, uno no permitido y la clave de servicio), `src/data/testing/fake.ts` (fábrica de `DataAccess` falso para tests de rutas) y los 3 tests de vigilancia de 6.2.
9. **Lint**: `no-restricted-imports` para `convex` y `@supabase/*` fuera de las carpetas permitidas (el de Supabase como aviso hasta la limpieza).
10. **`scripts/migrate/progress.mjs`** y **`docs/plan/2026-12-07-mapa-rls.md`** con una fila por política. Para esto el dueño corre `supabase/checks/rls_audit.sql` más un `select * from pg_policies` en el editor SQL y pasa la salida. Sin eso, el mapa sale de las migraciones y se marca "sin confirmar contra producción".
11. `.env.example` con `NEXT_PUBLIC_CONVEX_URL`, `CONVEX_DEPLOY_KEY`, `JARRE_SERVICE_KEY` y las de login.

Hecho cuando: `npm run typecheck`, `npm run lint` y `npm run test` pasan en `convex`; con el backend local se puede entrar con Google y ver la cabecera con el perfil; `progress.mjs` informa los pendientes por frente.

No toca: ninguna ruta de `src/app/api/` (salvo lo que el tipo de `withAuth` obligue, que es nada: el campo `supabase` sigue), ningún archivo de `src/components/` fuera de `logout-button.tsx`.

### 5.2.1 Fase 0 entregada (2026-12-07): qué quedó y qué cambió respecto de este plan

Rama `convex`. Productores: `npm run typecheck`, `npm run test` (los dos proyectos), `npm run build`, `node scripts/migrate/progress.mjs`.

Lo que cambió, con su porqué (la medición le ganó al plan):

1. **`user_profiles.email` en vez de `auth_subject`** (3.3). La tabla de usuarios de Convex Auth es `user_profiles`.
2. **El token de acceso dura 1 hora**, el máximo que firma Convex Auth (por defecto 60 s). Una ruta lee, llama a un modelo durante minutos y escribe con el mismo token; con 60 s esas escrituras fallarían. No es lo que mantiene viva la sesión: cada función lee la fila de la sesión, así que cerrar sesión corta en el acto (test en `tests/convex/auth.test.ts`).
3. **El navegador abre una conexión a Convex**, solo para el login (iniciar el flujo de Google y saber si la sesión sigue viva). Los datos se siguen leyendo en el servidor. Por eso el CSP de `next.config.ts` suma el origen de Convex en `connect-src`.
4. **`src/components/header.tsx` se tocó en la fase 0** (el plan decía que no): sin eso la cabecera lanzaba "ruta sin migrar" en toda página con sesión y no se cumplía "ver la cabecera con el perfil". Lee el perfil de `data.account` y muestra 0 tarjetas pendientes hasta que el frente C agregue `review.headerCounts()`. El archivo sigue siendo del frente C.
5. **Un solo `DataAccess`** para usuario y servicio: cada adaptador recibe `{ user, service }` y elige con cuál llama cada método. `dataForService()` devuelve el mismo tipo sin usuario (los métodos de usuario fallan `unauthenticated`).
6. **`convex/<dominio>.ts` existe vacío para los 16 dominios y `convex/migrate.ts`**, para que `convex/_generated/api.d.ts` ya los liste. Los frentes no levantan backend y no pueden regenerar ese archivo; así ninguno lo toca. Un frente que necesite un módulo nuevo lo pide.
7. **El falso es por método, no por dominio**: `fakeData({ review: { due: async () => [...] } })`. Lo no simulado lanza con su nombre. Ningún frente edita `src/data/testing/fake.ts`.
8. **Las páginas `signup`, `forgot-password` y `reset-password` y `/auth/callback` redirigen a `/login`** (solo Google). Las rutas nuevas del login son `POST /auth/signin`, `/auth/refresh` y `/auth/signout`.
9. **`tsconfig.json` suma `allowImportingTsExtensions`**: los ayudantes de test de Convex Auth se publican como TypeScript.
10. **`src/lib/db/` y `src/lib/xp.ts` no tenían dueño** en 5.3 (3 consultas y 1 RPC): quedan para el frente H. `progress.mjs` arranca en **367**, no 370: las 2 de la cabecera y la de `getProfile` ya salieron.
11. **Los 3 errores de `npm run lint` son anteriores** (`e2e/tests/harness.ts`, `src/components/inline-quiz.tsx` y `src/components/voice/use-unified-voice-session.ts`, los tres de `react-hooks` y en archivos que esta rama no tocó, o sea iguales a `main` en `cddbec5`). La regla nueva de Convex no tiene ninguna falla; la de Supabase da avisos, uno por archivo sin migrar.
12. **Riesgos anotados para el frente M**: una clave de un `jsonb` que empiece con `$` o `_`, o con caracteres fuera de ASCII, o un objeto de más de 16 niveles, no entra a Convex: el ensayo lo detecta. `phase` es texto y ordena como texto (`'10' < '2'`): quien ordene por fase lo hace en JS.
13. **No ejercitado**: la vuelta desde Google en un navegador (hacen falta credenciales reales, 5.6 paso 3) y cualquier función con datos reales. La máquina estaba muy cargada al empezar (load 63 a 194), así que ningún tiempo de esta fase vale como medición.

Cómo arranca cada frente (worktree propio desde `convex`, sin tocar `main`):

```
git -C ~/Desktop/_projects/jarre worktree add ~/Desktop/_projects/jarre-wt/<frente> -b convex-<frente> convex
cd ~/Desktop/_projects/jarre-wt/<frente> && npm ci
node scripts/migrate/progress.mjs --front <LETRA>     # sus archivos y lo que falta
npm run test:convex                                    # sin backend
```

`<frente>` es `a` … `h`, `m`, `t`. Archivos compartidos cerrados, además de los de 5.1: `convex/_generated/*`, `convex/auth.ts`, `convex/users.ts`, `convex/convex.config.ts`, `src/data/errors.ts`, `src/data/testing/fake.ts`, `tests/convex/harness.ts`, `tests/convex/guards.test.ts`, `tests/guards/*`, `src/lib/api/errors.ts`, `src/proxy.ts`, `tsconfig.json`, `next.config.ts`, `scripts/migrate/progress.mjs`. El mapa de RLS lo edita cada frente solo en las filas de sus tablas.

### 5.3 Frentes en paralelo (después de la fase 0)

Tamaños: S hasta 10 consultas, M hasta 45, L más de 45 o con lógica delicada. "Consultas" son los `.from(` medidos en los archivos del frente.

| Frente | Dominio | Archivos | Consultas | Tamaño |
|---|---|---:|---:|---|
| A | Contenido y lecciones (lectura) | 19 | 34 | M |
| B | Carga de contenido y audio (scripts) | 10 | 38 | M |
| C | Repaso | 13 | 40 | M |
| D | Evaluaciones y progreso | 15 | 43 | M |
| E | Voz (servidor) y memoria del tutor | 16 | 62 | L |
| F | Recursos propios, pipeline e insights | 15 | 97 | L |
| G | Notas y anotaciones | 5 | 10 | S |
| H | Cuenta, uso, pagos y pantallas compuestas | 17 | 40 | M |
| M | Migración de datos | nuevos | | M |
| T | Arnés e2e y CI sobre Convex | `e2e/**`, CI | | M |

Los 10 pueden correr a la vez: no comparten ningún archivo. Por la regla de pocos frentes del dueño, el orden sugerido es de a 3: primero A, B y M (dan datos y lecciones reales a los demás), después C, D y E, después F, G y H, y T en cualquier hueco.

Cada frente es dueño, además de lo que lista su ficha, de: `convex/<dominio>.ts`, `src/data/ports/<dominio>.ts`, `src/data/convex/<dominio>.ts` y `tests/convex/<dominio>.test.ts` (los tres primeros ya existen vacíos desde la fase 0). El dominio `account` (completo desde la fase 0) y `src/lib/db/`, `src/lib/xp.ts` son del frente H.

**Definición de hecho común a los frentes A a H**:

- `progress.mjs` da 0 para los archivos del frente.
- Ningún archivo del frente importa `@supabase/*`, `@/lib/supabase/*` ni `@/lib/db/*`.
- Las filas del mapa de RLS del frente están marcadas con función y test.
- Tests de 6.1 en verde: funciones de Convex (acceso incluido) y rutas con el `DataAccess` falso.
- El contrato de cada ruta no cambió: el test de la ruta compara la salida con una respuesta guardada de la versión de Supabase (`tests/fixtures/routes/<ruta>.json`, que el frente graba antes de tocar, contra el Supabase local del e2e o a mano con datos sintéticos).
- `npm run typecheck`, `lint` y `test` en verde en su rama y en un worktree limpio.

#### Frente A · Contenido y lecciones (lectura)

- **Archivos**: `src/lib/lessons/` (`lesson-content.ts`, `drills.ts` y sus tests), `src/lib/translation/translate-service.ts`, `src/lib/curriculum/template.ts`, `src/lib/practice/transcribe.ts`, `src/app/api/concepts/`, `src/app/api/curriculum/`, `src/app/api/interview/`, `src/app/api/practice/`, `src/app/learn/[resourceId]/feed/page.tsx`, `src/app/learn/[resourceId]/questions/page.tsx`.
- **Dominios**: `content`, `translations`.
- **Contrato** (`ports/content.ts`): `lesson(resource_id)` devuelve en una lectura lo que hoy arma `fetchLessonContent` (recurso con su cuerpo, secciones, conceptos, quizzes activos, segmentos, drills); `lessonVersion(resource_id)`; `drills(resource_id)`; `resourcesWithDrills(ids)`; `conceptDefinitions(ids)`; `curriculumTemplate(track)`; lecturas puntuales para entrevista y práctica. `ports/translations.ts`: `get` y `put` por sección, recurso y quiz (`put` es de servicio y sube la versión).
- **Usa de otros**: `files.audioUrls` (frente B; la firma está fija desde la fase 0).
- **Tests**: la lección completa sale igual que el fixture; un recurso con `created_by` de otro usuario no se ve (familia D); la versión cambia cuando el frente B escribe; traducciones solo se escriben por servicio.
- **No toca**: `src/lib/lessons/lesson-format.ts` (es del formato de lección, sin base), `scripts/`.

#### Frente B · Carga de contenido y audio

- **Archivos**: `scripts/seed-lesson.ts`, `seed-concept-cards.ts`, `seed-unlocked-concepts.ts`, `check-concepts.ts`, `check-mastery.ts`, `audit-curriculum.ts`, `export-curriculum-template.ts`, `measure-tutor-instruction.ts`, `probe-voice-tutor.ts`, `src/app/api/feed/`.
- **Dominios**: `contentWrite`, `files`.
- **Contrato**: `contentWrite.upsertLesson(payload)` en lotes que respetan los topes (una lección grande son varias mutaciones; cada una sube la versión), `deactivateMissing`, `deleteMissing`, `enrollOwner` (usa `model/review.enrollCards` y `model/mastery.setConceptLevel`); `files.uploadAudio`, `files.audioUrls`.
- **Lo que no puede cambiar**: la línea de comando `npx tsx scripts/seed-lesson.ts <json> [--user] [--tts] [--dry-run] [--enroll | --no-enroll]` y su salida. Los constructores de `~/Desktop/demaria/50-aprender/entrevistas/*/` y `proyectos/` solo llaman a ese comando (medido: ninguno importa Supabase). `scripts/align-drill-segments.ts` no toca la base y no se edita.
- **Tests**: cargar dos veces la misma lección deja las mismas filas y el progreso de repaso intacto; una lección sin un quiz que antes tenía lo desactiva; un audio con el mismo `sha256` no se vuelve a subir; `--dry-run` no escribe.
- **Hecho además cuando**: una lección real de `50-aprender` se carga en el backend local y se ve en `/learn/<id>` (lo comprueba la integración).

#### Frente C · Repaso

- **Archivos**: `src/app/api/review/` (8 rutas), `src/lib/review/apply-schedule.ts`, `src/app/review/` (3 páginas), `src/components/header.tsx`.
- **Dominio**: `review`.
- **Contrato**: `due({ limit })`, `deck(...)`, `quick(...)`, `random(...)`, `byResource(resource_id)`, `stats()`, `enroll(card_ids)`, `applyResult(schedule_id, next)` (recibe el estado FSRS ya calculado por `apply-schedule.ts` y lo guarda junto con `review_stats`, XP y nivel en una mutación), `headerCounts()` (un documento más un rango con tope).
- **Tests**: pendientes por índice con tope; inscribir dos veces no duplica; `applyResult` de una tarjeta ajena falla; `review_stats` cuadra con las filas después de una secuencia de repasos.

#### Frente D · Evaluaciones y progreso

- **Archivos**: `src/app/api/evaluate/[evaluationId]/`, `generate/`, `history/`, `retry-save/`, `submit/`; `src/lib/evaluate/save-results.ts`; `src/app/evaluation/`; `src/app/api/exercises/`, `learn/`, `projects/`, `engagement/`, `quiz/`, `self-explanation/`; `src/app/learn/[resourceId]/page.tsx`.
- **Dominios**: `evaluations`, `progress`.
- **Contrato**: `evaluations.save(result)` guarda en una mutación lo que `save-results.ts` hace hoy en 14 consultas (evaluación, preguntas, respuestas, nivel, historial, repaso, consumo, perfil); `evaluations.get(id)`, `history()`; `progress.learn.get` y `upsert`, `progress.exercises.submit`, `progress.projects.list` y `updateStatus`.
- **Tests**: `save` es todo o nada; preguntas y respuestas de una evaluación ajena no se leen (familia B); el nombre del concepto llega resuelto (hoy es el join que arregló el commit `9632038`).
- **No toca**: `src/app/api/evaluate/voice-*` (son del frente E).

#### Frente E · Voz (servidor) y memoria del tutor

- **Archivos**: `src/app/api/voice/` (9 rutas), `src/app/api/evaluate/voice-score/`, `voice-practice-score/`, `voice-teach-score/`, `src/lib/voice/session-digest.ts`, `src/lib/voice/transcript-store.ts`, `src/lib/learner-memory.ts`, `src/lib/tutor/evidence-digest.ts`, `src/lib/tutor/evidence.ts`.
- **Dominios**: `voice`, `tutorMemory`.
- **Contrato**: `voice.start(...)`, `context(session)` (una lectura para lo que hoy son 10 consultas), `appendTranscript(session_id, user_id, rows)` (de servicio, idempotente por `session_id` y `client_turn_id`, hasta 100 filas, y actualiza `last_activity_at` en la misma mutación), `end(...)`, `transcript(session_id, { cursor })` paginado, `saveDigest(...)`, `practiceResult(...)`; `tutorMemory.get` y `upsert`, `evidence.add`, `list`, `delete`.
- **Tests**: mandar dos veces el mismo lote no duplica; dos lotes cruzados quedan ordenados por `client_seq`; transcripción de una sesión ajena no se lee; el cierre con el digest fallido deja `digest_status` como hoy; `voice_daily` suma al cerrar.
- **No toca**: nada en `src/components/`, ningún hook, `src/lib/voice/` fuera de los dos archivos nombrados (el resto es audio y cliente). El cuerpo y la respuesta de `/api/voice/session/*` no cambian ni en un campo.

#### Frente F · Recursos propios, pipeline e insights

- **Archivos**: `src/app/api/resources/` (3), `src/app/api/pipeline/` (2), `src/app/api/insights/`, `src/lib/pipeline/orchestrator.ts`, `sync-user-resource.ts`, `stages/write-to-db.ts`, `stages/link-concepts.ts`, `src/lib/ingest/link-to-curriculum.ts`, `src/lib/insights/generate-insights.ts`, `src/app/resources/[id]/page.tsx`, `scripts/run-pipeline-resource.ts`. Borra `scripts/tmp-run-pdf-pipeline.ts`.
- **Dominios**: `userResources`, `pipeline`, `insights`.
- **Contrato**: `pipeline.createJob`, `updateJob`, `saveStageOutput(job_id, stage, json)` (a archivos), `stageOutput(job_id, stage)`, `writeCourse(payload)` (lo que hace `write-to-db.ts` en 19 consultas, en lotes, subiendo la versión); `userResources.ingest`, `get`, `remove`, `explorationSummary`; `insights.list`, `generate`, `setStatus`.
- **Tests**: una salida de etapa de 4 MB se guarda y se lee; `remove` borra los hijos (hoy lo hace el `ON DELETE CASCADE`: en Convex es explícito); conceptos de un recurso ajeno no se leen (familia B).
- **No toca**: `src/lib/pipeline/stages/resolve-pdf.ts`, `src/lib/pipeline/fetch/`, `src/lib/pdf/` (cambios ajenos sin commitear, y no consultan la base).

#### Frente G · Notas y anotaciones

- **Archivos**: `src/app/api/annotations/`, `src/app/api/notes/` (3), `src/app/resource/[resourceId]/page.tsx`.
- **Dominio**: `notes`.
- **Contrato**: `annotations.list(section_id)`, `create`, `update`, `remove`; `notes.get(resource_id)`, `saveSections`, `saveCanvas`, `saveLayout`.
- **Tests**: las cuatro operaciones sobre una anotación ajena fallan (las 4 políticas de la familia A); los tres guardados de notas no se pisan entre sí.

#### Frente H · Cuenta, uso, pagos y pantallas compuestas

- **Archivos**: `src/app/api/billing/` (3), `src/app/api/webhooks/` (2), `src/lib/billing/`, `src/app/api/user/` (2), `src/lib/api/rate-limit.ts`, `src/app/api/byok/`, `playground/`, `proxy-pdf/` (solo cambian de firma de contexto), `src/app/profile/page.tsx`, `src/app/library/page.tsx`, `src/app/mi-sistema/page.tsx`.
- **Dominios**: `billing`, `usage`, `screens`.
- **Contrato**: `billing.customer`, `setSubscription`, `markEventProcessed(provider, event_id)` (devuelve si ya estaba: es la idempotencia de los webhooks); `usage.today()`, `month()`, `voiceSeconds(...)` (leen `usage_daily` y `voice_daily`), `tokenHistory()`; `screens.library()`, `screens.miSistema()`, `screens.profile()`: una función de Convex por pantalla, que reemplaza 10, 6 y 1 consultas.
- **Tests**: un webhook repetido no cambia el estado; los límites dan lo mismo que sumando filas; `library()` no lee `resource_bodies`.

#### Frente M · Migración de datos

- **Archivos**: `scripts/migrate/` (nuevo), `convex/migrate.ts`, `tests/migrate/`.
- **Contrato**: el de 4.2.
- **Tests**: cada transformador con filas de ejemplo de cada tabla (sintéticas); importar dos veces da el mismo estado; `verify` detecta una fila cambiada, una faltante y un archivo con otro hash.
- **Hecho cuando**: el ensayo completo de 4.5 pasa contra el deployment local con datos reales y queda escrito cuánto tardó cada paso.
- **No toca**: nada fuera de sus carpetas. Lee Supabase, nunca escribe.

#### Frente T · Arnés e2e y CI

- **Archivos**: `e2e/**`, `.github/workflows/ci.yml`, la sección e2e del `README`.
- **Entrega**: `npm run e2e:up` levanta un backend local de Convex en un puerto propio (no el 3210, que usa la landing), crea el usuario de prueba, carga las lecciones con el seed del frente B; `e2e/lib/env.mjs` rechaza cualquier URL de Convex que no sea local; el login de prueba; el CI con Node 22 y el proyecto de tests de Convex.
- **Hecho cuando**: `npm run e2e:local` recorre los flujos de hoy contra Convex. Depende de A y B para el recorrido completo, y se termina en la integración.

### 5.4 Integración, corte y limpieza (en serie, del orquestador)

1. **Integración**: fusionar los frentes en `convex` de a uno, en el orden A, B, M, C, D, E, G, H, F, T. Después de cada uno: typecheck, lint, tests y `progress.mjs`. Traer `main`. Al final: e2e completo con el backend local y el ensayo de migración.
2. **Revisión de acceso**: el mapa de RLS sin filas vacías; los 3 tests de vigilancia en verde; una lectura del diff de `convex/` por un agente que no escribió ningún frente, con una sola pregunta: qué puede leer o escribir un usuario que no es el dueño de la fila.
3. **Medición de costo**: con el backend local, contar documentos y bytes leídos por carga de las 5 pantallas más usadas (biblioteca, lección, repaso, cabecera, contexto de voz) y compararlos con la estimación de 5.5.
4. **Corte**: 4.5.
5. **Limpieza** (una semana después del corte, un frente solo): todo lo de 3.8, borrar `convex/migrate.ts` (y con él `scripts/migrate/import.ts` y `verify.ts`, que solo lo llaman a él) y el `supabase` que lanza, pasar la regla de lint de Supabase a error, actualizar `CLAUDE.md`, `README.md` y `docs/ARCHITECTURE.md`. `scripts/migrate/export.ts` se conserva hasta que el dueño borre Supabase.

### 5.4.1 Integración entregada (2026-12-07): qué quedó, qué midió y qué falta

Rama `convex`. Productores: `npx tsc --noEmit`, `npx tsc --noEmit -p convex/tsconfig.json`, `npm run test:convex`, `npx vitest run`, `npx eslint`, `node scripts/migrate/progress.mjs`, `npm run build`, y el ensayo local de `docs/plan/2026-12-07-migracion-dryrun.md`. Los frentes A, B, M, C, D, E, G, H y F están fusionados, en ese orden; después de cada uno los seis chequeos dieron código 0 salvo el lint, que arrastró los 3 errores viejos hasta que se arreglaron al final. `progress.mjs` da 0. `main` no tenía commits nuevos respecto de `convex` (`git log convex..main` vacío: la rama salió de `cddbec5`, que ya trae el orbe de voz), así que traerlo no cambió nada.

Lo que cambió respecto de este plan, con su porqué:

1. **El `supabase` que lanza se borró en la integración**, no en la limpieza (5.4 paso 5): ya no lo pedía nadie. `withAuth` entrega `{ data, user, params, byokKeys }` y `getSession()` `{ user, forbidden, data }`. `src/auth/unmigrated.ts` no existe más.
2. **La página `/learn/[resourceId]` seguía pasando el cliente viejo** a `loadLessonContent` y `toPracticeDrills` (no tenía `.from(`, así que `progress.mjs` no la contaba): con el puente del frente A habría fallado "ruta sin migrar" en producción. Ahora pasa `data`. Lo mismo `scripts/audit-curriculum.ts` y `scripts/export-curriculum-template.ts`, que usaban `createClient` de Supabase: usan `dataForService()`.
3. **`src/lib/xp.ts` y `src/lib/db/queries/user.ts` se borraron**: después de fusionar los frentes no tenían ningún llamador (el XP se otorga dentro de las mutaciones y el idioma sale de `data.account`). `src/lib/db/token-usage.ts` pasó a `src/lib/token-usage.ts`. En `src/lib/db/` quedan `tables.ts` y `helpers.ts`, sin uso, para la limpieza.
4. **Borrar una sección arrastra las filas del alumno como en Postgres** (`convex/model/content.ts`: `sectionHeldByEvaluation`, `releaseSectionLearnerRows`), al regenerar un curso (`convex/pipeline.ts`) y al quitar una sección con el seed (`convex/contentWrite.ts`): se borran sus anotaciones y sus sesiones de voz con transcripciones y evidencia; `section_id` queda nulo en `exercise_results` y en la evidencia restante. Una sección con una sesión de voz a la que apunta una evaluación no se borra, porque esa clave foránea no tenía ON DELETE y el DELETE fallaba. Índices nuevos: `by_section` en `section_annotations`, `exercise_results`, `learner_evidence` y `voice_sessions`, y `by_user_resource` en `voice_sessions` (lo usa `userResources.remove`, que antes recorría todas las sesiones del usuario). `voice_daily` no se descuenta al borrar sesiones: el tiempo ya se gastó.
5. **`resources` gana `section_count` y `drill_count`** (se suma a 3.6.6). Medido: `screens:library` leía 1.099,9 kB por carga sin caché, la mitad por leer una sección entera y un drill por recurso para saber si existen; con los contadores lee 569,7 kB. Los mantiene `countLessonParts` en cada alta y baja de sección o drill, y la importación los calcula.
6. **`learner_evidence.id` ya no tiene valor por defecto**: el campo es un número y quien inserta lo da (`convex/tutorMemory.ts`).

**Ensayo local** (backend local en 3220/3221, datos reales de producción leídos una vez, load entre 7 y 39, así que los tiempos son orientativos):

| Paso | Resultado | Productor |
|---|---|---|
| Exportar | 41 tablas, 17,8 MB de filas, 441 archivos, 173,2 MiB, 139 s. El primer intento falló en `token_usage: count failed` sin mensaje y el segundo pasó: el export no reintenta un conteo | `scripts/migrate/export.ts` |
| En seco | 0 errores, 0 avisos, 247 lotes | `scripts/migrate/import.ts --report` |
| Escribir | 43.588 documentos y 441 archivos (181,6 MB) en 33 s; `voice_transcripts` 32.559 filas en 163 lotes, 16 s | `import.ts --write --url http://127.0.0.1:3220` |
| Verificar | todo coincide, 4,5 s | `scripts/migrate/verify.ts` |
| Repetir | 0 nuevos, 0 cambiados, 0 subidos, 9 s | `import.ts --write` otra vez |
| Build | código 0 | `npm run build` |
| Lección real con sesión | `/learn/mural` (de `50-aprender/entrevistas/2026-12-mural`) responde 200 con su título y 11 URL de audio de Convex, una por drill; el audio baja (200, audio/mp4). Sin sesión redirige a `/login` | `next dev` más una sesión abierta en el backend local con `auth:public:_internal_dangerous_signIn` (Google no se puede ejercitar sin las credenciales del dueño) |
| Lección grande | `seed-lesson.ts` con `3y-health-tecnica-repaso` (1,1 MB, 105 conceptos, 105 secciones, 176 quizzes, 210 tarjetas, 105 drills): 79 s la primera vez, 41 s la segunda sin cambios; la página responde 200 con 980 kB | `scripts/seed-lesson.ts`, `curl` |
| Salida de etapa de 4 MB | 4.185.004 bytes guardados en 128 ms y leídos iguales en 86 ms | `data.pipeline.saveStageOutput` y `stageOutputs` contra el backend local |

**Medición de costo** (5.4 paso 3). Cada número sale de `usageStats` de `npx convex logs --jsonl` sobre el backend local con los datos reales, con cachés vacías, una sesión del dueño. "En caché" son llamadas que Convex contestó sin leer.

| Carga | Llamadas | En caché | Documentos | kB leídos | Qué lee |
|---|---:|---:|---:|---:|---|
| Biblioteca, primera vez | 4 | 1 | 1.102 | 580,5 | `screens:library` 569,7; cabecera 9,4; perfil 1,4 |
| Biblioteca, sin cambios | 5 | 4 | 14 | 9,4 | solo la cabecera |
| Lección (`sagan`), primera vez en el proceso de Next | 6 | 3 | 49 | 67,4 | `content:lesson` 56,8 |
| Lección, ya en memoria | 6 | 4 | 17 | 11,0 | `content:lessonVersion` 1,6; cabecera 9,4 |
| Lección grande (`3y-health-tecnica-repaso`), primera vez | 6 | 3 | 668 | 1.026,0 | `content:lesson` 1.015,9 |
| `/review` | 5 | 3 | 29 | 19,0 | `review:sessionCounts` 9,6; cabecera 9,4 |
| `/api/review/due` | 3 | 2 | 316 | 222,2 | `review:due` |
| `/api/review/stats` | 3 | 2 | 796 | 565,5 | `review:stats` (todas las filas de repaso) |
| Contexto de voz | 4 | 2 | 40 | 78,4 | `voice:sectionContext` |
| Cabecera (en toda página) | 1 | 0 | 14 | 9,4 | `review:headerCounts`: nunca sale de caché porque depende de la hora |
| `/mi-sistema` | 5 | 3 | 1.542 | 790,0 | `screens:miSistema` |

Contra la estimación de 5.5: la lección chica y el contexto de voz dan menos de lo estimado (67 kB contra 0,3 a 0,6 MB; 78 kB contra 0,2 MB); la cabecera da 14 documentos y 9,4 kB, no 2 documentos; la lección más grande pasa 1 MB la primera vez que un proceso de Next la abre.

Un mes como noviembre de 2026 (medido en el export: 16 días con actividad, 136 sesiones de voz, 1.933 líneas de transcripción) con estos supuestos, que no están medidos: 5 cargas de biblioteca sin caché y 60 páginas por día activo, una lección abierta por sesión de voz y una de cada tres en frío a 0,3 MB.

| Recurso | Un mes así | Incluido en Starter | De dónde sale |
|---|---|---|---|
| Database I/O | unos 80 MB de lectura (biblioteca 46, lecciones 15, contexto de voz 11, cabecera 9); con el triple de uso, 250 MB | 1 GB | tabla de arriba por los supuestos |
| Llamadas | menos de 10.000 | 1.000.000 | unas 5 por página (2 de sesión, perfil, cabecera y la lectura) |
| Base de datos | 17,5 MB de documentos; el archivo del backend local pesa 112 MB con el historial de dos importaciones, que es una cota superior | 500 MB | informe en seco; `du` sobre `.convex/local` |
| Archivos | 181,6 MB (441 audios) | 1 GB | `import.ts` |

Costo esperado: sigue siendo 0 USD por mes. Lo que más pesa y se podría bajar después, sin urgencia: `review:stats` (565 kB por llamada, la pide la cabecera del cliente) y `screens:miSistema` (790 kB).

**Decisiones del dueño que la integración solo midió**:

- **Resumen de exploración**: con `canonical_definition` en la lista de conceptos el prompt de `/api/resources/exploration-summary` crece 227.822 caracteres con los 691 conceptos de hoy, unos 57.000 tokens a 4 caracteres por token (el frente F estimó 35.000), de 11.500 a 68.500 solo la lista. En `token_usage` no hay ninguna fila `exploration_summary` ni `insight_debate_topics` desde febrero de 2026: hoy esa ruta no gasta porque no se usa. Productor: `concepts.jsonl` y `token_usage.jsonl` del export. Queda el código de F.
- **Tope de notas**: notas más lienzo, 1.000.000 bytes por documento (Postgres aceptaba 10 MB). Hoy `resource_notes` tiene 9 filas, 14,5 kB en total, la mayor de 2,7 kB (`resource_notes.jsonl` del export).
- **`GET` y `PUT /api/notes/[resourceId]`** (las secciones) no tienen llamador en el cliente. `src/lib/lessons/translate-service.ts` tampoco tiene llamadores. Candidatos a borrar; no se borraron.

**Lo que falta**:

- Frente T: el arnés e2e (`e2e/scripts/up.mjs`, `run.mjs`, `e2e/lib/env.mjs`, `global-setup.ts`) sigue levantando Supabase local, y el CI. Para entrar sin Google en local sirve la misma mutación que usa `tests/convex/harness.ts` (`_internal_dangerous_signIn`), con las cookies `__convexAuthJWT` y `__convexAuthRefreshToken`.
- Revisión de acceso (5.4 paso 2): la lectura del diff de `convex/` por un agente que no escribió ningún frente no se hizo.
- Corte (4.5): además de 5.6, **`VOICE_SESSION_TOKEN_SECRET` tiene que estar definida en Vercel**: `src/lib/voice/session-write-token.ts` cae hoy a `SUPABASE_SECRET_KEY`, y sin ninguna de las dos la voz no abre. El esquema nuevo se despliega antes de importar: un deployment con recursos importados antes de `section_count` no acepta el esquema hasta reimportar `resources`.
- Limpieza (3.8): `src/lib/supabase/`, `src/lib/db/`, los paquetes, las variables, el origen de Supabase en el CSP de `next.config.ts`, la regla de lint a error, `convex/migrate.ts`.

### 5.5 Convex recomendado y costo

**Recomendación**: un equipo de Convex nuevo solo para Jarre, con un proyecto `jarre`, en plan **Starter**. Región de Estados Unidos (las otras cuestan 1,3 veces). Las funciones de Vercel en la región más cercana a la de Convex.

Por qué:

- Las cuotas son por equipo. En el equipo de la landing, Jarre compartiría un Database I/O que ya está cerca del tope, y si el equipo se pasa en Free se desactivan todos sus proyectos, la landing incluida.
- Otro equipo aísla las dos cosas: ni Jarre puede tumbar la landing ni al revés.
- Starter y no Free: incluye lo mismo, pero si un mes se pasa cobra centavos en vez de cortar en medio de una sesión de estudio. Pide una tarjeta.
- Professional (25 USD por mes) no hace falta: lo único que suma para Jarre son los backups periódicos. Se reemplazan con `npx convex export` a mano o programado.

Uso estimado por mes contra lo incluido (estimación; se confirma con la medición de la integración):

| Recurso | Estimado | Incluido | De dónde sale |
|---|---|---|---|
| Base de datos | 60 MB | 500 MB | 18 MB de filas más índices |
| Archivos | 190 MB | 1 GB | 181,6 MB de audio más salidas del pipeline |
| Database I/O | 150 a 400 MB | 1 GB | Con 3.6 aplicado: lección 0,3 a 0,6 MB sin caché; contexto de voz 0,2 MB por sesión (136 sesiones en noviembre); biblioteca sin cuerpos; cabecera 2 documentos |
| Salida de datos | 0,2 a 0,6 GB | 1 GB | Audio de drills, unos 410 kB por archivo, con caché del navegador |
| Llamadas | menos de 100.000 | 1 M | Una o dos por ruta |

Costo esperado: **0 USD por mes**. Peor caso razonable (el doble de I/O y de salida): menos de 1 USD.

Sin el punto 3.6 la cuenta cambia: listar `resources` con `interview` adentro son 1,4 MB por carga de biblioteca, y la cabecera contando tarjetas con un `collect` son 0,5 MB por cada página. Eso solo pasaría el GB. Por eso 3.6 no es opcional.

Para la landing no se propone nada acá: su deployment no se toca. Si su tope de I/O sigue siendo un problema, pasar ese equipo a Starter es la salida barata, y es decisión aparte del dueño.

### 5.6 Pasos que solo puede hacer el dueño

1. Crear el equipo y el proyecto de Convex y elegir el plan (decisión 1).
2. Correr `rls_audit.sql` y `select * from pg_policies` en el editor SQL de Supabase y pasar la salida (fase 0).
3. En Google Cloud, en el cliente OAuth que hoy usa Supabase: agregar como URI de redireccionamiento autorizado `<URL de HTTP actions del deployment>/oauth/google/callback` (en la nube `https://<nombre>.convex.site/oauth/google/callback`; en local `http://127.0.0.1:3221/oauth/google/callback`). En Convex: `npx convex env set AUTH_GOOGLE_CLIENT_ID <id>`, `AUTH_GOOGLE_CLIENT_SECRET <secreto>`, `SITE_URL <origen de la app>` (la sesión solo puede volver a ese origen).
4. Cargar en Vercel: `CONVEX_DEPLOY_KEY` (producción y preview), `NEXT_PUBLIC_CONVEX_URL`, `JARRE_SERVICE_KEY`. En Convex: `JARRE_SERVICE_KEY`, `ALLOWED_USER_IDS`, `SITE_URL` (el origen de la app en producción). Sin `SITE_URL` un deployment en la nube no carga `convex/auth.ts`: el push falla con "SITE_URL is not set" en vez de caer en silencio a localhost; solo el backend local cae a `http://localhost:3000`. Las variables de Google no van en el corte: Jarre sale sin login (dueño, 2026-12-07). Cómo funciona eso y qué expone: 3.9. Los comandos exactos de cada secreto y el del corte: 4.7.
5. Cada push.
4b. Cargar en Vercel `VOICE_SESSION_TOKEN_SECRET` (al menos 32 caracteres): hoy la firma del token de escritura de voz cae a `SUPABASE_SECRET_KEY`, que se va.
6. El día del corte: no usar Jarre durante la ventana, entrar con Google y hacer el recorrido de 6.4.
7. Cuando quiera borrar Supabase: el archivo de 4.6.

## 6. Pruebas y verificación

### 6.1 Cómo prueba cada frente

Ningún test toca la red.

- **Funciones de Convex**: `convex-test` con vitest. Por cada función pública: el caso feliz, un usuario sin sesión, un usuario con sesión fuera de la lista, un usuario permitido que pide una fila ajena, y (si es de servicio) una clave incorrecta.
- **Rutas y librerías**: con `src/data/testing/fake.ts`, un `DataAccess` falso. El test comprueba qué le pide la ruta al puerto y que la respuesta JSON es la del fixture grabado.
- **Adaptadores**: un test por dominio que corre el adaptador contra `convex-test` (el cliente de `client.ts` acepta un transporte inyectado) para probar que puerto, adaptador y función encajan.
- **Scripts**: `seed-lesson` contra `convex-test` con una lección chica de `scripts/fixtures/`.

Límite conocido de `convex-test`: es un mock. No aplica los topes de tamaño ni de tiempo y los id no tienen el formato real. Por eso lo que depende de topes (lotes de importación, lección grande, salida de etapa de 4 MB) se prueba otra vez en la integración contra el backend local.

### 6.2 Tests de vigilancia (fase 0, corren siempre)

1. **Toda función pública tiene envoltorio**: recorre los módulos de `convex/` y falla si un export no fue creado por uno de los 5 envoltorios.
2. **Nadie importa un SDK de backend fuera de su carpeta**: recorre `src/` y `scripts/`.
3. **El esquema y los tipos no se duplican**: falla si en `src/` aparece una interfaz que declare una fila a mano (busca `interface .*Row` fuera de `src/data/types.ts`; las que existen hoy, como `DrillRow`, las reemplaza el frente dueño por `Row<'lesson_drills'>`).

### 6.3 Integración

- Backend local de Convex, de a una corrida, con el candado de trabajo pesado.
- `npm run e2e:local`: el recorrido de Playwright de hoy (navegación, lección, reconocimiento de drills, entrevista con micrófono simulado, salida) contra Convex.
- El ensayo de migración con datos reales y `verify` en verde.
- La medición de costo de 5.4.

### 6.4 El camino que el dueño recorre a mano

En producción, el día del corte, con su cuenta:

1. Entrar con Google. La cabecera muestra su racha, su XP y sus tarjetas pendientes, iguales a los de antes del corte.
2. `/library`: están sus lecciones, en sus pestañas y carpetas.
3. Abrir una lección de entrevista: se ven las secciones, suena el audio de un drill, "Frase por frase" corta bien.
4. Responder un quiz de la lección y recargar: el progreso quedó.
5. `/review`: hacer 3 tarjetas. El contador de pendientes baja en 3.
6. Abrir una charla de voz, decir dos frases, cerrarla. La sesión aparece con su transcripción y, al rato, su resumen.
7. Hacer una evaluación corta y abrir su página de resultado.
8. Escribir una nota y una anotación en una sección y recargar.
9. Desde la terminal: volver a cargar una lección con `seed-lesson.ts`. El cambio se ve al recargar y el progreso de repaso sigue.
10. Salir y volver a entrar.

### 6.5 Qué significa "terminado"

La migración está terminada cuando todo esto es verdad:

- Los 10 pasos de 6.4 pasan en producción.
- `progress.mjs` da 0. `grep -ri supabase` sobre el repo devuelve solo este plan y documentos históricos.
- `package.json` no tiene paquetes de Supabase. Vercel y el CI no tienen variables de Supabase. El build y el CI pasan sin ellas.
- `npm run check` y `npm run e2e:local` pasan.
- El mapa de RLS no tiene filas vacías.
- Los constructores de `50-aprender` cargan una lección nueva con su audio sin cambiar nada de su lado.
- Una semana de uso en Convex con el uso del panel dentro de lo estimado en 5.5.
- El archivo de 4.6 está hecho y Supabase se puede borrar cuando el dueño quiera.

## 7. Riesgos y decisiones del dueño

### 7.1 Decisiones que son del dueño (en orden de importancia)

1. **Equipo y plan de Convex (plata)**. Recomendado: equipo nuevo para Jarre en Starter, 0 USD de base, pide tarjeta, exceso en centavos. Alternativa: Free, que no pide tarjeta pero corta si se pasa. Hay que mirar en el panel si la cuenta admite otro equipo gratis.
2. **Login solo con Google, o también con contraseña**. Recomendado: solo Google. Las dos cuentas ya lo tienen y se borran las pantallas de registro, olvidé la contraseña y nueva contraseña. Conservar la contraseña pide el componente de Resend y una cuenta de Resend, y la contraseña actual no se puede pasar: habría que crearla de nuevo.
3. **Datos que no se migran**. Quedan solo en el archivo de Supabase: las 35 tablas muertas (entre ellas `section_notes`, con 9 notas suyas que ninguna pantalla muestra), las salidas intermedias de los 64 trabajos viejos del pipeline (39 MB) y los 5 PDF de `source-documents`. Si quiere esas 9 notas en algún lado, se exportan a un archivo de texto.
4. **Código de pagos (Stripe y LemonSqueezy)**. Producción corre en modo `self-hosted` y no cobra. Por defecto se migra (es parte del frente H, tamaño chico). Si prefiere borrarlo, el frente H baja de M a S.
5. **Cuándo borrar Supabase**. Ya dijo que no ahora. El plan lo deja listo para borrar desde una semana después del corte.

### 7.2 Riesgos que no necesitan decisión suya, con lo que se hace

| Riesgo | Qué se hace |
|---|---|
| El costo de lectura se dispara por documentos grandes o conteos | 3.6 es obligatorio; medición antes del corte (5.4); límite de uso por deployment con umbral de aviso |
| Una regla de RLS se pierde al pasar a funciones | Envoltorios obligatorios, test de vigilancia, mapa política por política, revisión por un agente ajeno |
| Convex Auth v2 es nueva (dos versiones) y con huecos | Se usa solo Google, que está documentado. El login está detrás de `src/auth/port.ts`: cambiarlo es un archivo |
| `fetchQuery` desde el servidor está marcado beta | Es una llamada HTTP simple. El adaptador es el único que la conoce |
| Pérdida de atomicidad donde hoy hay varias consultas sueltas | No empeora: hoy tampoco son atómicas, salvo `award_xp`. Mejora donde el puerto junta todo en una mutación (`evaluations.save`, `review.applyResult`) |
| Latencia: cada llamada va de Vercel a Convex | Una lectura por pantalla; región de Vercel pegada a la de Convex; se mide en la integración contra `scripts/perf/` |
| Los frentes se pisan o se desvían de `main` | Un dueño por archivo, archivos compartidos cerrados en la fase 0, contrato de rutas congelado, traer `main` antes de integrar |
| Dos backends locales de Convex chocan de puerto (la landing usa el 3210) | Solo la integración levanta backend, en puerto propio, con el candado de trabajo pesado |
| Las URL de audio dejan de vencer | Aceptado y explicado en 3.5. Se revierte con R2 detrás del mismo puerto |
| `convex-test` no aplica topes | Lo sensible a topes se repite contra el backend local |
| Atadura a Convex | Puertos, claves de dominio propias, forma de fila propia, `npx convex export` periódico, y el backend de código abierto como salida |

## 8. Fuera de alcance (anotado para después)

- Registro de repasos de solo agregar junto al estado de la tarjeta, como Anki y ts-fsrs v6 (2.7).
- Datos en vivo en la interfaz (transcripción de la charla mientras se habla): la puerta está en 3.2.
- Pasar el digest de voz de `after()` a una función programada de Convex con reintentos.
- Renombrar campos a camelCase, fechas a números y `mastery_level` a número: se puede hacer después con `@convex-dev/migrations`, tabla por tabla, sin apuro.
- Backups periódicos (plan Professional) o un `convex export` programado.

## Anexo A. Productores de cada número

Todo se midió el 2026-12-07 desde `~/Desktop/_projects/jarre`, en `main` (`ff1581b`), solo lectura. Los scripts de medición eran temporales y no quedaron en el repo. Cada uno se rehace con la receta de la derecha.

| Dato | Cómo se reproduce |
|---|---|
| 76 tablas, columnas, tipos, claves, RPC expuestas | `GET <SUPABASE_URL>/rest/v1/` con `Accept: application/openapi+json` y la clave secreta (variables leídas con `node --env-file=.env.local`) |
| Filas por tabla | `HEAD /rest/v1/<tabla>?select=*` con `Prefer: count=exact`, se lee `content-range` |
| kB por tabla, fila máxima, columna más pesada | `GET /rest/v1/<tabla>?select=*` paginado de a 1.000, sumando `Buffer.byteLength(JSON.stringify(fila))` |
| 368 consultas en 87 archivos, tablas y operaciones por archivo | `grep -rn "\.from("` sobre `src scripts engine e2e`, quedándose con `.from(TABLES.x` y `.from('tabla'`; sin tests |
| 2 RPC en uso | `grep -rn "\.rpc(" src scripts engine` |
| Tablas muertas | Para cada tabla viva en producción: `grep -rlw <tabla>` y `TABLES.<clave>` sobre `src scripts engine`, 0 archivos |
| Políticas, funciones, triggers, enums, índices | Recorrido de `supabase/migrations/*.sql` (116 archivos) aplicando CREATE y DROP en orden; `grep -ci "create policy"` da 97 y `"drop policy"` da 18 |
| Usuarios y proveedores | `GET /auth/v1/admin/users` con la clave secreta, leyendo solo cantidad, proveedores y fechas |
| Buckets, objetos y tamaños | `GET /storage/v1/bucket` y `POST /storage/v1/object/list/<bucket>` recursivo, sumando `metadata.size` |
| Realtime, cron, edge functions, server actions | `grep -rn "\.channel(\|postgres_changes"`, `grep -rln "pg_cron\|cron\.schedule" supabase/migrations`, `ls supabase/functions`, `grep -rl "'use server'" src`: todo vacío |
| Sesiones de voz por mes, estado de `pipeline_jobs` | `GET /rest/v1/voice_sessions?select=started_at,session_type` y `/pipeline_jobs?select=status,created_at`, agrupados |
| Archivos y consultas por frente | El mapa de archivos de arriba agrupado por los patrones de carpeta de cada ficha de 5.3: suma 368 y ningún archivo queda sin frente ni en dos |
| Constructores de lecciones | `grep -rl "createClient\|supabase-js\|SUPABASE_SECRET"` sobre `~/Desktop/demaria/50-aprender/entrevistas` y `proyectos`: 0 archivos; solo nombran `scripts/seed-lesson.ts` |
| La interfaz de voz no consulta la base | `grep -rln "TABLES\|supabase" src/components/voice src/components/ai-orb`: vacío |
| Precios, límites y estado de cada opción de login | Las páginas citadas en la sección 2, leídas el 2026-12-07 |

Lo que no se pudo medir y por qué:

- `pg_policies`, privilegios y tamaño real en disco de producción: piden la contraseña de la base o un rol temporal, y este plan no escribe nada en Supabase. Lo cierra el paso 2 de 5.6.
- Cuántos equipos gratis admite la cuenta de Convex del dueño y en qué plan está el equipo de la landing: se ve solo en su panel.
- La región del proyecto de Supabase y la de las funciones de Vercel: no están en el repo.
