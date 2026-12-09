# El evaluador del simulacro de entrevista: diseño del arreglo de raíz

Fecha: 2026-12-08 · Estado: implementado (sección 11: lo que cambió respecto del diseño) · Reemplaza el evaluador de un solo paso de `src/lib/interview/report.ts`.

## 1. El caso que falló

Sesión `voice_sessions.id = 70d5abed-e024-4fbf-9c5d-4965c807d59c` (lección `acme-care-ia`, estilo `real-call`, persona `expert` "Morgan", profundidad 1, 15 líneas, 394 s). El reporte dio 8/18 y fue injusto por tres causas de raíz, las tres verificadas en el código:

| # | Lo que pasó | Causa en el código |
|---|---|---|
| 1 | Experiencia real marcada como inventada: Inngest en Tisko, búsqueda híbrida en Harbor, Palley sobre Postgres | El evaluador no tiene ninguna fuente de hechos sobre quien aprende. Lo único que ve de él es negativo (`interview.context`: "has not used ... Temporal"). El builder de la lección tiene los ids de la base por drill (`ids`) y los pierde al escribir el JSON; `DrillSchema` además los descartaría (`src/lib/lessons/lesson-format.ts:77-97`). La regla dice "Judge every answer against the answer key and the lesson" (`report.ts:90`): lo que no está en la clave se lee como falso |
| 2 | "the guard" oído "Vanguard" y criticado como contenido; "Palley" oído "Bali", "Tisko" oído "Disco", "Inngest" oído "Ingest" | El evaluador lee la transcripción del reconocedor como si fuera lo que la persona quiso decir. La única regla de ASR cubre los términos clave y no impide que el mismo error se puntúe además como contenido (`report.ts:90`). `resolveInterviewSetup` tira los `heard_as` (`personas.ts:476`) |
| 3 | Una buena respuesta hablada de 30 s topea en 2/3; "How's your day going?" recibió 2/3 y un "faltó" | "3 only when every key point is there" (`report.ts:104`) contra el drill más parecido, que mide 60 a 120 palabras; la clave entera (58 preguntas y 27 curveballs, 91 k caracteres) va a una llamada real; "one entry per thing the interviewer asked" (`report.ts:109`) hace entrar al small talk; la UI suma todas las entradas (`interview-report.tsx:86-87`) |

Críticas válidas de ese reporte, que tienen que seguir saliendo después del arreglo:

- no nombró el hook `PreToolUse` cuando le preguntaron "what specific hooks";
- la respuesta de HIPAA quedó fina: sin decir qué es PHI ni qué es un BAA;
- abrió una respuesta de falta con la falta;
- "I learned Temporal's own syntax inside the first week": pasado afirmado de algo que no hizo.

El reporte no se guardó (la ruta lo devuelve sin escribirlo, `src/app/api/interview/report/route.ts:90-91`); la transcripción sí está en `voice_transcripts`.

## 2. Principios del diseño

1. **Notebook no sabe nada de ningún aprendiz.** Los hechos viajan en el JSON de la lección. El código de Notebook lee nombres agnósticos (`learner`, `facts`, `gaps`, `names`).
2. **Un hecho, un dueño.** Los hechos de quien aprende viven en un solo bloque de la lección, `interview.learner`. Lo escribe el builder desde la fuente del autor (en las lecciones del dueño, su base de conocimiento), pasa por `seed-lesson.ts` a `resource_bodies.interview` y de ahí lo leen el entrevistador en vivo y el evaluador. Ninguna copia a mano.
3. **Lo determinista, en código; lo de juicio, al modelo.** Qué turnos se puntúan, qué correcciones de ASR se aceptan, cuánto vale una respuesta y cuándo una afirmación puede llamarse falsa lo decide código con tests. El modelo lee, empareja y describe; no pone el número final.
4. **Un error de reconocimiento nunca es un error de contenido.** No por una regla del prompt sino por estructura: el paso que puntúa no recibe la transcripción cruda.
5. **Nunca "inventado" sin contradicción.** Una afirmación solo se marca falsa si cita el hecho o el punto de la clave que la contradice. Sin cita, el código la baja a "sin verificar".
6. **Sin camino viejo.** El evaluador de un paso, su regla de puntaje y la lista de términos sin `heard_as` se borran. No queda ningún flag.

## 3. La lección: lo que se agrega

### 3.1 `interview.learner` (nuevo)

En `InterviewConfigSchema` (`src/lib/interview/personas.ts`), con su esquema en un módulo propio, `src/lib/interview/learner.ts`:

```ts
export const LearnerFactSchema = z.object({
  /** Stable id, unique in the lesson. The author's own key (for the owner's lessons, the base id). */
  id: z.string().min(1).max(120),
  /** One atomic statement in English, as it could be said on a call: what, where, how deep, since when. */
  text: z.string().min(1).max(600),
  /** Proper nouns and terms this fact carries (products, tools, clients' public names): what a recognizer may garble. */
  names: z.array(z.string().min(1)).default([]),
  /** Where the author took it from; shown to nobody, kept for audits. */
  source: z.string().min(1).optional(),
});

export const LearnerGapSchema = z.object({
  id: z.string().min(1).max(120),
  /** What the learner has NOT done or used, as a name: "Temporal", "HIPAA-regulated work". */
  name: z.string().min(1),
  /** Optional: the honest line, when the author has one ("same problem solved with X; not yet with Y"). */
  text: z.string().min(1).max(600).optional(),
  /** Facts that are the honest alternative (ids of `facts`). */
  instead: z.array(z.string()).default([]),
  source: z.string().min(1).optional(),
});

export const LearnerSchema = z.object({
  facts: z.array(LearnerFactSchema).max(400).default([]),
  gaps: z.array(LearnerGapSchema).max(100).default([]),
});
```

Validaciones (`superRefine` de `InterviewConfigSchema`): ids únicos entre `facts` y `gaps`; cada `gaps[].instead` existe en `facts`.

Por qué en `interview` y no en cada drill: los dos lectores (entrevistador y evaluador) necesitan la unión, no el reparto por drill; `resource_bodies.interview` es `nullable(v.any())` (`convex/tables/content.ts:196-200`), así que no hay migración de Convex ni columna nueva en `lesson_drills`. El vínculo drill → hechos queda en el builder, que es quien lo valida (sección 4).

Por qué `gaps` aparte y no un hecho negativo: la regla "pasado afirmado de algo no hecho" necesita el nombre como dato (`name`), no una oración que haya que interpretar.

El bloque es opcional por naturaleza, no por compatibilidad: una lección armada de un video de YouTube no tiene hechos de nadie. Sin `learner`, el evaluador no tiene con qué contradecir una experiencia y toda afirmación propia queda "sin verificar" (sección 6.4). Es la misma regla, no otro camino.

### 3.2 `interview.key_terms` es el glosario (no se agrega otro)

`key_terms` ya es exactamente un glosario de nombres con sus variantes mal oídas (`term`, `heard_as`, `say`, `ipa`, `speak`; `src/lib/practice/key-terms.ts`). Crear un `glossary` al lado sería una segunda fuente. Lo que cambia:

- `resolveInterviewSetup` deja de aplanarlo: `InterviewSetup.keyTerms` pasa de `string[]` a `KeyTerm[]` (con `heardAs`). Se borra el uso de `keyTermName` en `personas.ts:476`.
- El builder lo genera en vez de copiarlo a mano (sección 4).

### 3.3 El vocabulario de la llamada (derivado, una función)

`callVocabulary(setup)` en `src/lib/interview/learner.ts` devuelve, sin duplicados: los `key_terms` (con sus `heard_as`), los `names` de cada hecho, los `name` de cada falta, y los nombres del contexto (persona, empresa si está en `key_terms`). Es lo único que leen el paso de lectura (sección 6.2) y el entrevistador en vivo (sección 5). No se guarda: se calcula.

### 3.4 Lo que sale de la lección

- De `interview.context` salen las oraciones sobre lo que el candidato no hizo ("He has not worked under HIPAA and has not used pgvector, Temporal, Kotlin, Hasura or AWS"): pasan a `learner.gaps`. El contexto describe la situación, no al candidato.
- `docs/lesson-format.md:78` (feedback después de cada respuesta) se reescribe: hoy el feedback es solo el reporte escrito.

## 4. Los builders: de la base al JSON

Hoy 18 builders en `~/Desktop/demaria/50-aprender/entrevistas/*/build-leccion-*.mjs`; 2 con `ids` por drill (`acme-ai`, `josta-josh`). Los hechos y el glosario los arma un solo módulo compartido, nuevo: `~/Desktop/demaria/50-aprender/entrevistas/_herramientas/aprendiz-desde-base.mjs`. Ningún builder resuelve la base por su cuenta.

```js
// aprendizDesdeBase({ drillIds, extraIds, empresa }) → { learner: { facts, gaps }, key_terms }
```

Qué hace, en orden:

1. **Hechos.** La unión de: los `ids` de todos los drills; todos los registros `kind: stack` (el índice de tecnología: dónde, con qué profundidad, desde cuándo; 62 hoy, una línea cada uno); y `extraIds`, la lista explícita del builder para lo que la vacante toca y ningún drill cita. Cada id se resuelve con `./kb show --private --json <id>` desde `~/Desktop/_projects/base` (el CLI de la base; nunca sus archivos). Un id que no existe frena el build. De cada registro: `id`, `text` (sin markdown, cortado en oración si pasa de 600), `source: "base:<id>"`.
2. **Nombres de cada hecho.** De la entidad del registro (`label` y `mentions` en `build/export/interview/interview.json`, sellado), del campo `also`, y en un registro `stack` el término antes de " (" o " · " ("Inngest", "Embeddings / hybrid search"). Así `labs.tisko` lleva `names: ["Tisko", "Inngest", "durable workflows"]` sin que nadie lo escriba.
3. **Faltas.** De `rule.never-claim.stack`: cada `never_say[].pattern` es una falta (`id: "gap.<slug>"`, `name: pattern`), y el `say[0].text` del registro es su `text`. Ya viene estructurado: no se parsea prosa. Una falta que no es de stack (HIPAA) necesita su registro en la base; si falta, se escribe en la base, no en el builder (pendiente 1, sección 10).
4. **Chequeo cruzado.** Un nombre no puede estar a la vez en un hecho `stack` y en una falta: frena el build (la base se contradice y eso se resuelve allá).
5. **Glosario.** `key_terms` sale de `build/export/interview/lexicon.json` (entradas con `scope` propio más las de `company === empresa`), con `term`, `heard_as`, `say`. Se borra la lista copiada a mano de cada builder. Los nombres de hechos que el léxico no tiene entran como término sin `heard_as`.
6. **Regla de cada drill.** `kind === 'answer'` sin `ids` frena el build (hoy la regla vive solo en el builder de acme-ai, línea 678): pasa al módulo compartido.

El builder solo hace `const { learner, key_terms } = aprendizDesdeBase({ drillIds: D.flatMap((d) => d.ids), extraIds: HECHOS_EXTRA, empresa: 'acme-care' })` y los pone en `interview`.

Tamaño esperado para `acme-care-ia`: 72 ids de drills más 62 de stack, unos 130 hechos de 100 a 400 caracteres: 25 a 35 k caracteres en `interview.learner`.

### Migración de las lecciones existentes

- `acme-care-ia` y `josta-josh`: adoptan el módulo, se regeneran y se vuelven a sembrar (`npx tsx scripts/seed-lesson.ts <json>`; el bloque `interview` ya viaja entero, `seed-lesson.ts:312-313`).
- Las otras 16: su builder llama al módulo sin `drillIds`. Reciben el índice de stack, las faltas y el glosario del léxico, que es lo que evita los falsos "inventado" sobre tecnología. Los `ids` por drill se agregan cuando esa lección vuelve a usarse para una entrevista; hasta entonces, lo que diga fuera del stack queda "sin verificar", nunca falso.
- Las lecciones de entrevistas ya pasadas no se regeneran.
- `scripts/seed-lesson.ts` no cambia de forma: valida con el `LessonSchema` nuevo. No hay script de migración de datos ni lectura doble.

## 5. El entrevistador en vivo

`src/lib/llm/voice-tutor-session.ts`. Una función nueva en `learner.ts`, `learnerForPrompt(learner)`, es el único render de hechos y faltas a texto, usada acá y en el evaluador.

- **Guiado (`buildInterviewSession`).** Sección nueva "What the candidate can truthfully draw on": los hechos y las faltas. Regla: si el candidato cuenta experiencia fuera de esa lista, se repregunta como lo haría una persona ("when was that, and where?"), nunca se trata como falsa; si afirma en pasado algo que figura como falta, se repregunta por el caso concreto. El entrevistador sigue sin evaluar en voz alta.
- **Llamada real (`buildRealCallSession`).** Sigue sin ver respuestas preparadas ni la clave. Recibe solo el vocabulario (`callVocabulary`), como lo que quedó de "skimmed the candidate's CV": "Names you may hear on this call". Gemini Live procesa el audio, no la transcripción: con los nombres en su instrucción entiende "Tisko" o "the guard" con más contexto (en la sesión que falló el propio modelo repitió "that vanguard layer").
- **El reconocedor no acepta pistas.** `inputAudioTranscription` es `AudioTranscriptionConfig`, una interfaz vacía en `@google/genai` 1.41.0 (`node_modules/@google/genai/dist/genai.d.ts:427`). No hay lista de frases que pasarle. Cuando el SDK la tenga, se alimenta con `callVocabulary` en `src/lib/voice/gemini-live.ts:250` y `live-token.ts:35`: la misma fuente. Un test lo vigila (sección 8).
- `INTERVIEW_PROMPT_VERSION` propio; se corrige `use-voice-session.ts:1463`, que hoy escribe la versión del tutor de aprendizaje en toda sesión.

## 6. El evaluador: dos pasos con código en el medio

```
transcripción ─▶ [A] lectura (modelo) ─▶ [B] validación y selección (código) ─▶ [C] juicio (modelo) ─▶ [D] cierre (código) ─▶ reporte
```

Módulos nuevos en `src/lib/interview/`: `call-reading.ts` (A y B), `report.ts` reescrito (C y D), `sounds-alike.ts`, `learner.ts`.

### 6.1 Paso A: la lectura de la llamada (una llamada al modelo)

Entra: contexto, persona, el vocabulario, `learnerForPrompt`, las preguntas de la clave solo con `id` y `ask`, los drills con `slug` y `text_en` ("lo que el candidato ensayó: las palabras más probables detrás de una frase rota"), y la transcripción numerada por línea.

Sale, por cada turno del entrevistador:

```ts
{
  turn: number,                      // 1-based, como turn-notes
  kind: TurnKind,                    // los 6 de TURN_KINDS, sin cambios
  topic: string, asks_for: string,   // lo que hoy da turn-notes
  ask: string | null,                // la pregunta, corta, en inglés, si kind lo pide
  key: { id: string, match: 'same_question' | 'same_topic' } | null,
  answer_lines: number[],            // líneas del candidato que contestan este turno
}
```

y una lista de reparaciones del reconocedor:

```ts
{ line: number, heard: string, meant: string, why: 'glossary' | 'fact' | 'rehearsed' | 'context' }
```

Reglas del prompt: la transcripción es reconocimiento de voz de alguien que habla una segunda lengua; antes de nada, reconstruir lo que quiso decir; una reparación es de pocas palabras (hasta 4 oídas, hasta 5 queridas), `heard` copiado literal; solo hacia un nombre del vocabulario, un nombre de un hecho, palabras de un drill o palabras dichas en otra línea de la misma llamada; nunca "mejorar" una respuesta ni completar lo que no se dijo; ante la duda, no reparar.

Este paso es el **único clasificador de turnos**. `turn-notes.ts` deja de tener su propia llamada: `buildTurnNotesMessages` y `parseTurnLabels` se borran y `buildTurnNotes` arma las notas del teleprompter desde la lectura (`kind`, `topic`, `asks_for` ya están ahí).

### 6.2 Paso B: validación y selección (código, determinista)

`settleReading(raw, transcript, setup, drills)`:

- **Reparaciones.** Se acepta una reparación solo si: `heard` es subcadena literal de esa línea; `meant` sale del vocabulario, de un `names`, del texto de un drill o de otra línea de la transcripción; y o bien `heard` es un `heard_as` del término (coincidencia exacta, sin más prueba), o bien `soundsAlike(heard, meant)` pasa. Si no pasa ninguna, la reparación no se aplica y el tramo queda marcado `unclear`.
- **`soundsAlike`** (`sounds-alike.ts`, puro): distancia de edición normalizada sobre una clave fonética que funde las confusiones de un reconocedor en inglés con hablante de castellano (b/v/p, d/t/th, k/g/c/q, s/z, vocales débiles fuera, artículos fuera). Umbral fijado con los pares de la sesión como positivos ("Bali"/"Palley", "Disco"/"Tisko", "Ingest"/"Inngest", "Vanguard"/"the guard", "community code"/"committed code") y negativos que tienen que fallar ("Temporal"/"Inngest", "Postgres"/"pgvector", "Gmail"/"HIPAA").
- **Texto querido.** Por línea del candidato: el texto con las reparaciones aceptadas aplicadas, y los tramos `unclear` entre marcas `[unclear: "…"]`.
- **Turnos puntuables.** `SCORED_KINDS = ['question']`, constante exportada. `small_talk`, `logistics`, `closing` y `statement_informs` no se puntúan ni aparecen en "Pregunta por pregunta". `statement_expects_confirmation` no lleva puntaje: se lista solo si el candidato no confirmó.
- **Clave por turno.** `key.id` tiene que existir en `setup.questions` o `setup.curveballs`; si no, `null`. Así el paso C recibe solo las entradas de la clave que se preguntaron de verdad: en la sesión que falló, 3 o 4 en lugar de 85. No hace falta guardar el sorteo de curveballs.
- **Medida de cada respuesta.** Palabras de las `answer_lines` y, si hay `timestamp`, segundos.
- **Secciones.** Solo las de los conceptos que prueban (`tests`) las claves emparejadas, **enteras**. Se borra el `slice(0, 2500)` (`report.ts:120`), que dejaba fuera `PreToolUse` (carácter 2620 de su sección). `InterviewLesson.sections` suma `concept_id` (el campo ya existe en `resource_sections`).

### 6.3 Paso C: el juicio (una llamada al modelo)

Entra, por cada turno puntuable: la pregunta como se hizo, la respuesta en texto querido, su medida, y su entrada de la clave si la hay (puntos clave, misconceptions, texto canónico del drill, y el tipo de coincidencia). Más `learnerForPrompt`, las secciones elegidas, los drills (`slug: title`) y el contexto. **No entra la transcripción cruda.**

Sale, por turno:

```ts
{
  turn: number,
  direct: boolean,                    // contestó lo que se preguntó
  concrete: boolean,                  // dio un mecanismo, un caso o un número
  essential: { point: string, said: boolean }[],   // lo que ESTA pregunta pide
  could_add: string[],                // puntos de la clave que sumarían; no bajan el puntaje
  order_problem: string | null,       // p. ej. "opened with the gap"
  good: string,                       // una línea en castellano
  better: string,                     // cómo decirlo, inglés hablado, 1 o 2 oraciones
}
```

más `claims`, `language`, `practice` y `summary`.

Reglas del prompt (reemplazan a "Judge every answer against the answer key"):

- **Qué es esencial.** Lo que la pregunta, como se hizo, necesita oír. De 1 a 3 puntos; una respuesta hablada fuerte dura 30 a 60 segundos y lleva dos o tres ideas con una prueba. Si la pregunta pide algo específico ("what specific hooks"), nombrarlo es esencial. Los demás puntos de la clave van a `could_add`.
- **`same_topic` no es `same_question`.** Con `same_topic` la clave es material de referencia, no una lista a cumplir. Solo una pregunta `must_know` hecha como tal (`same_question`) exige la lista canónica entera, ítem por ítem; ahí `essential` son todos sus ítems.
- **Tramos `[unclear]`.** Nunca cuentan en contra ni a favor. Si un punto esencial depende de un tramo así, `said: true`.
- **Afirmaciones (`claims`).** Por cada afirmación sobre la propia experiencia o sobre cómo funciona algo técnico:

  | Veredicto | Cuándo | Qué exige |
  |---|---|---|
  | `supported` | Lo sostiene un hecho, un drill o la lección | `refs` con el id |
  | `unverified` | Plausible y nada lo contradice | nada |
  | `contradicted` | Choca con una falta, un hecho, o es un misconception de la clave | `refs` con el id de la falta o del hecho, o la clave; y `right` |
  | `overclaim` | Va más lejos que el hecho (profundidad, escala, tiempo verbal: pasado de algo que figura como falta o como plan) | `refs` y `right` |

  Regla escrita: la ausencia de un hecho no es contradicción. Una experiencia que no está en la lista es `unverified`.
- **`language`.** Solo palabras que dijo, citadas del texto querido; nunca un tramo reparado ni `unclear`.

### 6.4 Paso D: el cierre (código, determinista)

`settleReport(judgement, reading, setup, drillSlugs)`:

- **El puntaje lo pone el código**, como ya hace `settleRating` en `src/lib/practice/recall-eval.ts`. `settleScore(q, centralProblem)`:

  | Puntaje | Ancla |
  |---|---|
  | 3 | Contestó directo, con algo concreto, dijo todo lo esencial y no afirmó nada contradicho. Que falten puntos de `could_add` no lo baja |
  | 2 | Contestó directo y bien, pero faltó un punto esencial, o no dio nada concreto, o el orden lo perjudica (`order_problem`) |
  | 1 | Está en tema pero faltó más de la mitad de lo esencial, o es genérica y sin prueba, o lleva una afirmación `contradicted`/`overclaim` en su respuesta |
  | 0 | No contestó lo que se preguntó, o lo central de la respuesta está contradicho |

  Con una afirmación `contradicted` u `overclaim` en las líneas de esa respuesta el tope es 1 si la afirmación es el centro de la respuesta y 2 si fue de pasada (`central` lo marca el paso C por afirmación).
- **Total.** Suma solo de los turnos puntuados; `max = 3 × turnos puntuados`. El reporte lleva `scored` y `total` calculados: la UI deja de sumar (`interview-report.tsx:86-87` se borra).
- **Afirmaciones.** Una `contradicted` u `overclaim` cuyo `refs` no nombra un id que exista en `learner` ni una clave emparejada baja a `unverified`. Con `learner` vacío, ninguna afirmación de experiencia propia puede quedar contradicha. Es la garantía de "nunca inventado sin contradicción", y no depende del modelo.
- **"Decí claro" (`terms`).** No lo escribe el modelo: son las reparaciones aceptadas cuyo `meant` es un término del vocabulario, más los tramos `unclear`. `heard` es lo que escribió el reconocedor y `say` el término con su `say` del glosario si lo tiene. La sección de pronunciación se queda, ahora con datos exactos, y por construcción lo que está ahí no está en el puntaje.
- **`language`.** Se descarta una entrada cuyo `said` toca un tramo reparado o `unclear`.
- **`practice`.** Como hoy: hasta 3 slugs que la lección tiene.
- **`must_know`.** Solo de turnos `same_question` con clave `must_know`.

### 6.5 Las críticas válidas, por dónde salen ahora

| Crítica | Camino |
|---|---|
| No nombró `PreToolUse` | La pregunta pide "specific hooks": nombrarlo es `essential`, `said: false` → 2/3 con el punto en "Faltó". La sección de hooks llega entera |
| HIPAA fina, sin PHI ni BAA | Clave `m03-phi-baa` por `same_topic`; qué es PHI y qué firma un BAA son lo esencial de "how do you ensure those standards" → 2/3 o 1/3 según lo dicho |
| Abrió con la falta | `order_problem` (misconception "opening with the gap" de la clave emparejada) → tope 2 |
| "I learned Temporal's syntax in the first week" | `overclaim` con `refs: ["gap.temporal"]`, `right`: "I'd learn Temporal's own syntax in the first week" → aparece en "Conceptos a corregir" y topea esa respuesta |

Y las injustas, por qué desaparecen: "Vanguard" es una reparación aceptada (va a "Decí claro" y el paso C lee "the guard"); Tisko, Inngest, Harbor y Palley son `supported` por hechos con su id; "How's your day going?" es `small_talk` y no entra; una respuesta de 30 s con lo esencial llega a 3.

### 6.6 Esquema del reporte y UI

`InterviewReportSchema` nuevo: `summary`, `total`, `max`, `questions[{turn, question, score, good, missing (los essential no dichos), could_add, better}]`, `claims[{said, verdict, right, refs}]`, `must_know`, `terms`, `language`, `practice`, `unverified[{said}]`. Se borran `misconceptions` y el `score` escrito por el modelo.

`interview-report.tsx`: el encabezado usa `total/max`; "Faltó" muestra `missing`; una línea nueva y tenue "Para sumar" con `could_add`; "Conceptos a corregir" lista `claims` contradichas y exageradas; una sección chica "No lo pude verificar" con las `unverified` de experiencia propia ("asegurate de poder sostenerlo con un caso"), que además le dice al autor de la lección qué hecho falta en su fuente.

### 6.7 Ruta, presupuesto y guardado

- `POST /api/interview/report`: lee la lección, corre A → B → C → D. Dos llamadas a `callDeepSeek`; `TOKEN_BUDGETS.INTERVIEW_READING` nuevo en `src/lib/constants.ts`. El prompt del paso C baja de unos 91 k caracteres a la clave emparejada más los hechos.
- El cuerpo suma `sessionId` y, por línea, `startedAt`/`endedAt` (los mismos que ya manda turn-notes).
- **El reporte se guarda.** Tabla nueva de Convex `interview_reports` (`session_id`, `user_id`, `resource_id`, `style`, `persona_id`, `depth`, `prompt_version`, `model`, `reading`, `report`, `created_at`; índice por `session_id`). Es una tabla nueva, sin migración de datos. Con eso un reporte se puede auditar y volver a correr, que hoy no se puede.
- `POST /api/interview/turn-notes` lee la lectura guardada de esa sesión; si todavía no existe, corre el paso A y la guarda. Una sola clasificación por llamada.

### 6.8 Los evaluadores hermanos

- `src/lib/practice/recall-eval.ts`: compara contra el drill propio, que es su referencia; no marca inventos. No cambia.
- `src/app/api/interview/coding-report`: mismo punto ciego sobre experiencia contada en voz alta. Recibe `learnerForPrompt` y la regla de tres veredictos en un cambio aparte, después de este (pendiente 3).

## 7. Qué se borra

- `report.ts`: `answerKey` con toda la clave, el system prompt entero, la regla "3 only when every key point is there", la rama `realCall` del prompt, `slice(0, 2500)`, `misconceptions` y `score` como campos del modelo.
- `personas.ts:476`: `key_terms.map(keyTermName)`; `InterviewSetup.keyTerms: string[]`.
- `turn-notes.ts`: `buildTurnNotesMessages`, `parseTurnLabels` y su llamada al modelo en la ruta; `TOKEN_BUDGETS.INTERVIEW_TURN_NOTES`.
- `interview-report.tsx:86-87`: la suma en el cliente.
- En cada builder: la lista `key_terms` a mano, las oraciones de faltas dentro de `context`, la regla local de `ids`.
- `keyTermName` si queda sin usos.

## 8. Tests

Sin red, con `vitest`, junto a cada módulo (`src/lib/interview/__tests__/`).

**Fixture.** `__tests__/fixtures/real-call-misheard.json`: la sesión que falló reducida a sus turnos decisivos y anonimizada (el repo es abierto: empresa y persona con otros nombres), con las frases del reconocedor intactas ("Vanguard", "In Bali", "Ingest", "Disco", "inside the first week") y una lección mínima con `learner` (hechos de Tisko, Harbor y Palley; faltas Temporal, pgvector y HIPAA), `key_terms` y 4 entradas de clave. La transcripción completa queda fuera del repo, para el replay.

| Test | Afirma |
|---|---|
| `learner.test.ts` | El esquema rechaza ids repetidos y un `instead` huérfano; `callVocabulary` no duplica; `learnerForPrompt` es estable (snapshot) |
| `sounds-alike.test.ts` | Los 5 pares positivos pasan y los negativos fallan |
| `call-reading.test.ts` | `settleReading` con una lectura grabada: acepta Bali→Palley, Disco→Tisko, Ingest→Inngest y Vanguard→the guard; rechaza una reparación cuyo `heard` no está en la línea, una hacia una palabra fuera del vocabulario y una que no suena parecido; "How's your day going?" queda fuera de los turnos puntuables; solo las claves emparejadas pasan; un `key.id` inventado queda en `null`; la sección elegida llega entera (contiene `PreToolUse` más allá del carácter 2500) |
| `report.test.ts` (reescrito) | El prompt del paso C no contiene "Vanguard", "Bali" ni "Disco" y sí "the guard" y "Tisko"; contiene los hechos y las faltas; no contiene claves no emparejadas. `settleScore`: una fila por ancla de la tabla. `settleReport`: una `contradicted` sin `refs` válido baja a `unverified`; con `learner` vacío ninguna experiencia queda contradicha; la de Temporal con `refs: ["gap.temporal"]` se conserva y topea su respuesta; `terms` sale de las reparaciones y nunca coincide con un `missing`; una entrada de `language` sobre un tramo reparado se descarta; `total` y `max` cuentan solo turnos puntuados; un juicio grabado del caso da: hooks 2/3 con `PreToolUse` en `missing`, HIPAA por debajo de 3 con PHI/BAA, la de stack con `order_problem` y el overclaim, y la de verificación 3/3 |
| `turn-notes.test.ts` | Las notas se arman desde la lectura, con los mismos campos que hoy |
| `personas.test.ts` | `keyTerms` conserva `heard_as`; `learner` inválido no rompe el setup |
| `voice-tutor-session.test.ts` | El guiado lleva hechos y faltas; la llamada real lleva solo nombres y ninguna respuesta preparada |
| `lesson-format` | Una lección con `interview.learner` valida; el fixture de `tests/fixtures/lessons` se actualiza |
| Vigía del SDK | Un test de tipos falla el día que `AudioTranscriptionConfig` tenga campos: ahí se conecta `callVocabulary` |
| Builder | `aprendiz-desde-base.test.mjs` con una base de mentira (un `kb` falso por `PATH`): id inexistente frena, nombre en hecho y en falta frena, drill `answer` sin ids frena |

**Replay con modelo real, a pedido.** `scripts/replay-interview-report.ts --lesson <json> --transcript <json> --live`: corre A → D contra DeepSeek con la transcripción completa y guarda lectura y reporte en `.tmp/interview-replay/`. Sin `--live` no llama a nada. Imprime una lista de comprobación: las 4 injusticias ausentes y las 4 críticas válidas presentes. Es la prueba de aceptación del arreglo; se corre a mano y se anota lo que costó.

## 9. Archivos que cambian

Notebook (`~/Desktop/_projects/jarre`):

| Archivo | Cambio |
|---|---|
| `src/lib/interview/learner.ts` | nuevo: esquemas, `callVocabulary`, `learnerForPrompt` |
| `src/lib/interview/sounds-alike.ts` | nuevo |
| `src/lib/interview/call-reading.ts` | nuevo: paso A (mensajes y parseo) y paso B |
| `src/lib/interview/report.ts` | reescrito: paso C y paso D |
| `src/lib/interview/turn-notes.ts` | pierde su clasificador; arma notas desde la lectura |
| `src/lib/interview/personas.ts` | `learner` en el esquema; `keyTerms: KeyTerm[]` |
| `src/lib/llm/voice-tutor-session.ts` | hechos en el guiado, nombres en la llamada real, versión de prompt propia |
| `src/components/voice/use-voice-session.ts` | `promptVersion` correcto por modo |
| `src/app/api/interview/report/route.ts` | A → D, guarda el reporte |
| `src/app/api/interview/turn-notes/route.ts` | lee o crea la lectura |
| `src/components/practice/interview-report.tsx`, `interview-mode.tsx` | esquema nuevo, total del servidor, manda `sessionId` y tiempos |
| `src/data/ports/content.ts`, `src/data/convex/content.ts`, `convex/content.ts` | `concept_id` en las secciones de `InterviewLesson` |
| `convex/tables/voice.ts`, `convex/` (escritura y lectura), puerto y adaptador | tabla `interview_reports` |
| `src/lib/constants.ts` | `INTERVIEW_READING`; sale `INTERVIEW_TURN_NOTES` |
| `docs/lesson-format.md` | `interview.learner`, `key_terms` como glosario, la sección Interview al día |
| `scripts/replay-interview-report.ts` | nuevo |
| tests de la sección 8 | nuevos o reescritos |

Fuera de Notebook: `_herramientas/aprendiz-desde-base.mjs` (nuevo, con su test) y los 18 builders (llaman al módulo, pierden sus copias).

Orden de trabajo, cada paso con su test y commiteable solo: (1) `learner.ts`, esquema y `personas.ts`; (2) módulo de builders, regenerar y sembrar `acme-care-ia` en el deployment de desarrollo; (3) `sounds-alike.ts` y `call-reading.ts`; (4) `report.ts`, ruta y UI; (5) `turn-notes` sobre la lectura; (6) prompt del entrevistador; (7) tabla `interview_reports`; (8) replay en vivo y los otros builders.

## 10. Pendientes y riesgos

1. **La falta de HIPAA no es un registro estructurado de la base.** `rule.never-claim.stack` cubre stack. Hay que confirmar con `./kb query --private HIPAA` si existe un registro citables como falta; si no, se escribe en la base (es de su dueño) y el módulo lo toma de ahí.
2. **Sobre-reparación.** El paso A puede querer "arreglar" un error real hacia la respuesta ensayada. Lo frenan tres cosas con test: tamaño de la reparación, `heard` literal y `soundsAlike`. Lo que no pase queda `unclear`, que no suma ni resta.
3. **`coding-report`** queda para un cambio aparte con la misma regla de tres veredictos.
4. **`key_terms` crece** con los nombres de hechos. Lo leen también la práctica de drills (`scoring.ts`, `pronunciation.ts`, `word-help.tsx`). Un término solo actúa cuando aparece en el texto del drill, pero hay que confirmarlo con sus tests antes de sembrar una lección con 100 términos.
5. **Dos llamadas en vez de una**: más latencia en el cierre (el paso A suma una espera). Si molesta, el paso A puede correr apenas termina la llamada, mientras se monta la pantalla del reporte.
6. **`kb match` contra la vacante** podría reemplazar a `HECHOS_EXTRA` (evidencia por requisito, automática). No se midió si su salida sirve tal cual; queda como mejora, no como parte de este arreglo.

## 11. Implementado: lo que cambió respecto del diseño

- **Sin ruta de turn-notes.** La lectura vuelve con el reporte (`POST /api/interview/report` responde `{ report, notes }`) y la pantalla pide una sola vez (`use-interview-closing.ts`). Así hay una sola clasificación por llamada sin carrera entre dos rutas; `src/app/api/interview/turn-notes` se borró. El archivo descargable pasó a `version: 2`, `labeled_by: "after-call-reading"`.
- **`key_terms` no crece con los nombres de los hechos.** El glosario queda como glosario (léxico de la base más los términos propios de la lección); `callVocabulary` une glosario, `names` y faltas en el momento. La práctica de drills no ve más términos que antes (pendiente 4 resuelto por construcción).
- **Una orquestación.** `src/lib/interview/run-report.ts` corre A → D con el modelo inyectado; la ruta y `scripts/replay-interview-report.ts` usan la misma función.
- **Reparaciones recortadas.** En la corrida en vivo el modelo copió palabras de contexto alrededor de cada reparación ("Vanguard checks every file edit" → "the guard checks every file edit") y el tope de palabras las rechazó todas. `trimRepair` deja solo las palabras que difieren antes de validar.
- **Dos anclas más en texto literal.** Un punto esencial que es un nombre (`names`: PreToolUse, BAA) cuenta como dicho solo si el nombre está en la respuesta: en vivo el juez dio por dicho PreToolUse y BAA sin que se nombraran. Una afirmación `contradicted` u `overclaim` necesita `evidence`, las palabras exactas del hecho, la falta o la clave citada que la contradicen; si no están en ese ítem, baja a `unverified` (en vivo el juez marcó como exagerada "Palley on Postgres and hybrid search in Harbor" citando los dos hechos que la sostienen).
- **El juez lee las palabras del entrevistador** además del resumen de la lectura: el resumen había perdido el "specific" de "what specific hooks".
- **Clave `must_know` por tema.** Con una clave `must_know` emparejada por tema, los puntos esenciales salen de esa clave (lo que se sabe de memoria sobre el tema se usa cada vez que el tema aparece).
- **`order_problem` llega al reporte** (línea "Orden" en la pantalla): sin eso el aprendiz no veía por qué una respuesta quedó en 2.
- **Una contradicción central da 0, una exageración central topea en 1**; cualquiera de pasada topea en 2.
- **Faltas.** Salen de `rule.never-claim.stack` (`GAP_RECORDS` en `_herramientas/aprendiz-desde-base.mjs`; un patrón regex se lee como nombre: `\bTemporal\b(?!\s+LOD)` es "Temporal"). HIPAA y FastAPI no tienen registro en la base: las oraciones del `context` se sacaron igual y quedan pendientes del dueño (sección 10, pendiente 1).
- **`names` de un hecho**: la entidad del registro si es un proyecto (y el texto se prefija con ella cuando no la nombra), el término de un registro `stack`, y toda mención con nombre propio de las entidades del export que aparece en el texto. `also` no entra: son sinónimos de búsqueda en castellano, no nombres que se dicen.
- **Builders.** Los 16 que arman una entrevista llaman al módulo. 12 se reconstruyeron y solo cambió `interview` (`key_terms`, `learner`, y en acme-ai y josta-josh el `context`); 4 (`2026-11-acme-care`, `monogram`, `svitla`, `mural`) ya no reproducen su JSON guardado (conceptos o drills distintos), así que su código usa el módulo pero su JSON no se reescribió para no cambiar textos ni audios.


## 12. Después de la revisión a ciegas (2026-12-08, noche)

Una revisión a ciegas del cambio encontró un bloqueante de privacidad y cuatro agujeros por los que volvían las fallas 1 y 2 o el evaluador quedaba blando. Lo que cambió, desde la raíz:

- **Qué entra a `learner`.** El builder lee solo el export sellado de entrevistas de la base (`./kb export interview`), que tiene exactamente lo que la base marca como decible en una entrevista; nunca `kb show --private` para el contenido. Un hecho es un registro que afirma algo del aprendiz (los tipos buscables de la base menos sus tipos de regla): una regla, una regla de nombres o una `never-claim` que cita un drill se queda en los `ids` del drill para `kb check` y nunca es un hecho (había entrado una regla cuyo texto era el nombre que prohíbe). Un id citado que no está en el export se deja afuera y se imprime, para que el dueño lo marque en la base; un id que no existe frena el build. `kb check` corre sobre todo el bloque y un nombre bloqueado frena el build (pasó: un registro privado de una lección traía la ruta de una carpeta de cliente con su nombre). Ningún hecho se corta: hasta 3000 caracteres, y uno más largo se parte en la base.
- **`scope`.** Cada hecho es `lesson` (lo que citan los drills y los extra de la lección) o `index` (el índice de stack). El entrevistador guiado lee solo los `lesson` (su bloque bajó de 38,6k a 21,4k caracteres en la lección de la ronda de IA); el reporte lee todos. La lectura (paso A) ya no recibe los hechos: le alcanza el vocabulario (su prompt bajó de 112k a 72k caracteres).
- **`context` sin el aprendiz.** El builder frena si el `context` nombra un proyecto o el perfil del aprendiz. Se sacaron esas oraciones de 3y-ia, josta-josh, aws-cicd, loom-texas, _siempre y 3y-health.
- **Nombres cortos.** `names` son menciones con nombre propio (sin la descripción entre paréntesis) y los términos de los registros "X · where: …"; ninguno de más de cuatro palabras. La llamada real recibe los nombres sin las faltas.
- **Evidencia que no se finge.** Contra una falta, la afirmación tiene que nombrarla. Contra un hecho, la clave o una sección (que ahora se citan como `section:<concept_id>`), al menos tres palabras literales del ítem; contra un hecho, además, palabras que la afirmación no dice (un hecho que comparte las palabras de la afirmación la respalda). Una letra o una palabra tomada de un hecho que respalda ya no tumban nada.
- **Reparaciones que no cambian lo dicho.** Se reemplaza y se busca solo como palabra entera ("disco" nunca toca "discotheque"). Se rechaza cuando lo oído ya es un nombre de la llamada o uno contiene al otro (Redux/Redis, Preact/React, PostgREST/Postgres, MSSQL/MySQL, Nest/Next.js), cuando hay una negación o un número (can/can't, fifteen/fifty), o cuando es demasiado corto (a/I). Un tramo `[unclear]` por línea.
- **Lo técnico dudoso se ve.** Una afirmación técnica que parece equivocada y que nada de la lección resuelve es `doubtful` y sale en "Revisá esto", sin tocar el puntaje; una afirmación falsa sin ítem que la contradiga deja de ser falsa pero no desaparece.
- **`[unclear]` no da crédito.** Un punto esencial que depende de un tramo no entendido queda afuera: ni a favor ni en contra.
- **Los nombres de un punto, por código.** En la corrida en vivo el juez escribió "PreToolUse guard on edits…" sin llenar `names` y lo dio por dicho; ahora un punto exige también los nombres técnicos que escribe (sigla, mayúscula interna, nombre con punto), y una sigla dicha con sus palabras ("business associate agreement") o un sonido del glosario cuenta.
- **Un tropiezo del modelo no es un 0.** Si la lectura no es el JSON pedido o deja más de un turno sin etiqueta, o el juicio deja afuera un turno puntuado, se pide una vez más y después el reporte falla con "probá de nuevo".
- **El caso es dato.** La lista de chequeos del caso vive junto a la lección (`esperado-reporte-2026-12-08.json`, `--expect`); Jarre solo conoce los tipos de chequeo (`report-expectations.ts`). `--from <dir>` vuelve a cerrar, sin pagar, las respuestas crudas de una corrida.
- **Evidencia guardada.** `__tests__/fixtures/real-call-misheard.live.json` tiene las respuestas crudas de DeepSeek de la corrida en vivo (versión `interview-report-2026-12-08b`), anonimizadas, y `live-run.test.ts` las cierra con el código de hoy: los ocho chequeos del caso pasan. Los nombres del aprendiz en fixtures, tests y docs son inventados (mismo fenómeno fonético).

Resultado sobre la llamada real (una corrida en vivo, 50.491 tokens; los pasos B y D cerrados otra vez con `--from`): 8/15, con los ocho chequeos en verde. Antes: 8/18 con las cuatro injusticias.

## 13. Dos fallas de calibración del reporte del 2026-12-09

Sesión `9f9931b9-df10-40bc-980b-71b0aa4ee208` (misma lección, profundidad 3, 13/21 en producción). El principio del dueño (2026-12-09): lo que el aprendiz dice de su propia experiencia es verdad, y se le cree a él antes que a los hechos. Los hechos de una lección son afirmaciones positivas y nunca están completos.

| # | Lo que pasó | Causa en el código (versión `interview-report-2026-12-08b`) | Regla nueva |
|---|---|---|---|
| 1 | "…a web game that reached more than 10,000 users and every user has like 100 characters" salió como "Va más lejos de lo que hiciste", con "the number of characters per user is not in the facts, so don't state it" | `groundedAgainst` aceptaba como evidencia tres palabras literales de un hecho que la afirmación no dijera: "at more than ten thousand users" pasa (la afirmación dice "10,000"), aunque el hecho no dice nada de personajes por usuario. Y el prompt pedía "overclaim" para "more depth, scale or time than the fact says" | El texto de un hecho nunca va contra una afirmación. Algo propio es falso solo contra lo que el autor descarta de forma explícita: una falta que la afirmación nombra, o una redacción que un hecho prohíbe (`facts[].never_say`, que el builder saca de los `never_say` de la base) y que la afirmación y la respuesta dicen (`saysForbidden`, en código; hacen falta las dos llaves: el modelo cita el hecho y el código encuentra la redacción). Lo demás es "No lo pude verificar". La clave y las secciones solo contradicen afirmaciones técnicas. Una afirmación que el modelo sostiene contra un hecho o una falta es propia, la etiquete como la etiquete |
| 2 | La respuesta de PHI sacó 1/3: "patient data only goes to the vendor that signs their BAA…" perdió los puntos por no decir las letras PHI | `essentialSaid` exigía literal todo nombre técnico que el punto escribiera, siglas incluidas, aunque el concepto estuviera dicho en palabras simples | El literal es para nombres propios (una herramienta, un archivo, un evento de hook, un proyecto). Una sigla que no es nombre de un hecho o una falta abrevia un concepto: vale con las letras, deletreada o con las palabras del candidato citadas por el modelo (`in_words`: dos palabras o más, literales en la respuesta, no repetidas para otra sigla). Un nombre que el entrevistador ya dijo en su pregunta es el tema, no algo a repetir. Palabras comunes que el modelo lista como nombre no son nombre |

Lo que se descartó: la rama "contradice la misma cantidad que da un hecho" (otro número para lo mismo). No se pudo hacer determinista sin acusar afirmaciones verdaderas: "100 characters" por usuario contra "1 million characters" en total comparten atributo y difieren en número. Los números que el dueño no quiere oír ya están como `never_say` ("1M users").

El orden (dueño, 2026-12-09): preguntado directamente por algo que no hizo, usó o midió, decir la falta primero y en claro y después el trabajo real más cercano es lo correcto. "Abrió con la falta" queda solo para preguntas de cómo haría algo. En el prompt, y en código: un turno cuya pregunta nombra una falta del aprendiz no lleva problema de orden (`gapsAsked`), y el juicio lo lee en ese turno.

Límites que quedan: el modelo sigue decidiendo si una afirmación es propia o técnica (una propia etiquetada técnica y contradicha con cita literal de una sección pasaría); una cita de `in_words` que existe en la respuesta pero significa otra cosa la juzga el modelo; "Guardian" por el nombre entero de un proyecto no se repara (uno contiene al otro), así que un `never_say` con `near` no ve esa respuesta.

Tests sin red: `report-own-claims.test.ts` sobre `fixtures/real-call-own-claims.json` (la llamada del 2026-12-09, recortada y anonimizada). Chequeos del caso: `esperado-reporte-2026-12-09.json` junto a la lección (tipos nuevos `credited`, `low`, `no_order_problem`).

## 14. La respuesta que el reconocedor perdió (2026-12-09, noche)

Sesión `9a4af344-1d3d-4770-a6b5-11a15aa5a1fb` (misma lección, llamada real, 508 s, 14/33 en producción con la versión `interview-report-2026-12-09`). Tres ceros que nadie se ganó: "Do you have any questions about the format?" (0/3) y, dos veces, la pregunta del flujo de trabajo, cuya respuesta no llegó a la transcripción.

### 14.1 Qué pasó con la respuesta

Lo que quedó guardado (`voice_sessions.client_diag` y `voice_transcripts`):

- El entrevistador terminó de preguntar a los 60,8 s (`turn_complete`). El primer fragmento de transcripción del candidato llegó a los 97,8 s (`input_first`) y fue todo lo que hubo: "É, isso.". Treinta y siete segundos de respuesta en inglés quedaron en dos palabras en portugués; el entrevistador volvió a preguntar y el candidato dijo "I just told you. What's going on?".
- No fue el micrófono ni el corte de turno: `micNoSignalMs` 0, `micUnheard` 0, `micVoiceMs` 169.584, 5.065 fragmentos de audio enviados, y las respuestas siguientes (de 30 a 57 s) se transcribieron enteras con la misma ventana `patient` de 1.700 ms.
- La transcripción venía cambiando de idioma desde antes: "¿Qué?" (35 s), "É, não, não. Thanks for clarifying…" (53 s), y después "¿Eh? So, yes…". En la sesión anterior (`9f9931b9`) hay tres líneas así ("É,", "É, sure…", "É, só basicamente…").
- La sesión corría con `inputAudioTranscription: {}`, que según la referencia es detección automática de idioma: "languageCodes … If omitted or empty, defaults to automatic language detection" (https://ai.google.dev/api/live#AudioTranscriptionConfig).

Lo que no se puede probar con lo guardado: el audio no se guarda, así que no hay forma de saber si el modelo (que oye el audio, no la transcripción) entendió algo de esa respuesta. Su repregunta ("To get a better picture, could you tell me how you incorporate AI…") es la de alguien que no recibió contenido.

Reproducido con `scripts/probe-live-input-language.ts` (texto en inglés leído por una voz en castellano de `say`, como micrófono, contra `gemini-3.8-live`; cuatro sesiones por brazo, dos líneas por sesión; `docs/research/voice-probe/input-language-2026-12-09-a.json` y `-b.json`):

| Brazo | Líneas con otro idioma | Línea corta que perdió su cola |
|---|---|---|
| `auto` (`{}`, lo que corría) | 5 de 8 | 2 de 4: "Eh, no, no. Thanks for clarifying that and I'm ready to start." volvió como "¿Eh? No, no." y como "¿Qué no no?" |
| `hint` (`languageCodes: ['en-US']`, con API key) | 0 de 8 | 0 de 4 |
| `token` (lo mismo por el token efímero, el camino de producción) | 1 de 8 ("¿Qué? So yes, and keep…", el resto en inglés) | 0 de 4 |

El mecanismo es ese: una muletilla que suena a castellano o portugués al principio de la línea cambia el idioma del reconocedor, y el inglés que sigue se pierde o se escribe mal. La pista lo baja mucho y no lo elimina. La voz de `say` es más cerrada que la de una persona y la sonda no llegó a perder una respuesta larga entera como en producción: reproduce el cambio de idioma y la pérdida de la cola, no los 37 s.

### 14.2 El idioma de entrada

La API acepta hoy una pista de idioma para la transcripción de entrada: `inputAudioTranscription.languageCodes` (BCP-47), y además `customVocabulary` (misma referencia; guía en https://ai.google.dev/gemini-api/docs/live-api/capabilities). `speechConfig.languageCode` existe en 3.8 pero es de la voz de salida. `@google/genai` lo tipa desde la 3.x; la 1.41 instalada tipa `AudioTranscriptionConfig` vacío y manda el objeto tal cual, así que no hizo falta subir el SDK (un salto de versión mayor, y `package-lock.json` tenía cambios de otro).

- `src/lib/voice/live-language.ts`: una sesión en inglés que no es bilingüe manda `languageCodes: ['en-US']`; una en castellano o bilingüe sigue en detección automática. Una sola función arma el objeto para el token (`live-token.ts`, que bloquea ese campo) y para el socket (`gemini-live.ts`), así no pueden diferir; la página manda `inputLanguage` con cada pedido de token.
- Es una pista, no un candado: la referencia no promete más. Por eso lo que sigue (14.3 y 14.4) no depende de que alcance.
- `customVocabulary` no se manda todavía: el token bloquea la configuración de transcripción, así que los nombres de la llamada tendrían que viajar al pedido del token, y no está medido. `transcription-hints-watch.test.ts` lo recuerda el día que se suba el SDK.

### 14.3 El reporte

| # | Lo que pasó | Causa en el código | Regla nueva |
|---|---|---|---|
| 1 | "Do you have any questions about the format?" con 0/3, y su repetición con 2/3 | La lectura la etiquetó `question`: la regla "el tipo es lo que el turno pide al final" y una definición de `logistics` que excluía todo lo dicho como pregunta | Una pregunta sobre la llamada misma (formato, agenda, tiempo, "any questions before we start?", si está listo, si se oye) es `logistics`. En el prompt, y en código: `isCallLogistics` lee la última oración que pregunta y gana sobre lo que diga la lectura. Angosto a propósito: "do you have any questions for me?" no entra |
| 2 | 0/3 con cinco puntos "faltó" para "É, isso.", y otro 0/3 para "I just told you. What's going on?" | Todo turno `question` con alguna línea de respuesta se puntuaba, hubiera o no una respuesta en ella | `unheardReason`: sin ninguna palabra en inglés una vez sacadas las muletillas y las palabras en otro idioma (`nothing`, `other_language`), o una línea corta (hasta 15 palabras) que dice que la conversación se rompió o que la lectura marca como "no es un intento de responder" (`broken`). Una respuesta de más de 15 palabras nunca se descarta: una mala respuesta se puntúa como mala. "No.", "Postgres." y "I don't know." son respuestas |
| 3 | La misma pregunta contada dos veces | Cada turno del entrevistador era una pregunta nueva | La pregunta repetida justo después de una no escuchada es la misma (`repeats`): por la misma clave, o porque la lectura lo dice y las claves no difieren. Una pregunta nueva y más angosta después de la disculpa (otra clave) es otra pregunta, diga lo que diga la lectura. Si la segunda vez sí hubo respuesta, se puntúa ahí y no se lista nada como perdido |

El reporte lleva `unheard` (una entrada por pregunta: lo que escribió el reconocedor, cuántas veces se preguntó, si volvió en otro idioma), fuera de `total` y `max`, y `other_language_lines`. El juicio no ve esos turnos y se le dice que no son culpa del candidato (en producción el resumen abría con "dos turnos seguidos sin respuesta real"). Una nota de inglés que cita palabras en otro idioma se descarta: son del reconocedor.

En pantalla: "No se escuchó tu respuesta" en el lugar de la pregunta, sin puntaje ni "faltó", con lo que quedó escrito; y arriba "Parte de lo que dijiste se transcribió en otro idioma: el reconocedor pudo perder esas respuestas".

### 14.4 En la llamada

`src/lib/voice/transcript-language.ts` (sin modelo: signos y letras que el inglés no escribe, palabras de función del castellano y el portugués que no son palabras del inglés, otros alfabetos; los nombres de la llamada con tilde no cuentan). Cuando la última línea del candidato quedó casi toda en otro idioma, el simulacro muestra una nota chica debajo del estado ("Lo último se transcribió en otro idioma: si no te entendió, repetilo más despacio") hasta su línea siguiente. No frena nada.

### 14.5 Resultado

Sobre la misma llamada, una corrida en vivo (53.036 tokens, `.tmp/interview-replay/2026-12-09-9a4af344-after`): 12/21. Sin puntaje las dos preguntas de formato; la del flujo de trabajo como no escuchada, una vez por sus dos pedidos; el ejemplo del número perdido y la de fallas del proveedor siguen en 3/3. La de autorización previa quedó en 2/3 en esa corrida y no por este cambio: la lectura la emparejó como la misma pregunta de una clave `must_know` (en producción, como el mismo tema) y a la respuesta le faltó un ítem de la respuesta canónica ("that's the shape of my PDF pipeline").

Las dos corridas guardadas de antes, cerradas otra vez con `--from`: 9/15 y 11/21, iguales, con sus chequeos en verde y ninguna pregunta descartada.

Tests sin red: `report-lost-answer.test.ts` sobre `fixtures/real-call-lost-answer.json` (la llamada recortada y anonimizada, con las respuestas crudas de la corrida en vivo), también con la lectura que tuvo producción (formato como pregunta, nada marcado), donde decide solo el código; `transcript-language.test.ts`, `live-language.test.ts`. Chequeos del caso: `esperado-reporte-2026-12-09b.json` junto a la lección (tipos nuevos `unheard`, `score`, `total`, `other_language`).

Límites que quedan: la pista de idioma no garantiza nada (si el reconocedor igual pierde una respuesta, el reporte la deja fuera en vez de puntuarla, pero la llamada ya la perdió); una respuesta perdida a medias, con algo de inglés en pie, se puntúa por lo que quedó; "no es un intento de responder" lo decide el modelo dentro del tope de 15 palabras; el detector de idioma solo conoce el inglés como idioma de la llamada.
