# El entrevistador que pregunta mejor y la traza completa de cada sesión

Fecha: 2026-12-09. Alcance: el simulacro de entrevista por voz (`src/components/practice/interview-mode.tsx`), estilos Guiada y Llamada real. Diseño y plan; lo que quedó implementado, y en qué difiere del diseño, está en la sección 8.

## 0. Dos correcciones al encargo

1. **La base es Convex, no Supabase.** Las tablas vivas están en `convex/tables/voice.ts` (`voice_sessions`, `voice_transcripts`, `interview_reports`) y las funciones en `convex/voice.ts`; `supabase/migrations/` es la historia de Postgres. `interview_reports` no tiene fila de Postgres ("New with the Convex backend", `convex/tables/voice.ts:91-97`). Un campo o una tabla nueva es un cambio de esquema de Convex más su deploy, no una migración SQL. El archivo de esquema dice que está cerrado y que un campo nuevo se pide al orquestador (`convex/tables/voice.ts:6-7`).
2. **La regla citada de Nivel 3 es la de Nivel 2.** "Alternate: after the answer to a new topic, your next question is a follow-up on THAT answer" es `INTERVIEW_DEPTHS[2].rule` (`src/lib/interview/personas.ts:299`). La de Nivel 3 dice "ask **up to** two follow-ups ... before moving to a new topic" (`personas.ts:308`): cero repreguntas la cumple. Eso es parte del diagnóstico.

## 1. Diagnóstico: por qué preguntó flojo

Evidencia de la sesión: `836f99c5` (Guiada, Nivel 3, 11 min 38 s): 11 preguntas, 1 repregunta, no volvió sobre AWS; `0e3fb705` (Llamada real, Nivel 3): cerró sola a los 6 min. Resumen del dueño en el scratchpad de la sesión; el reporte guardado está en `interview_reports` por `session_id`.

Causas, cada una con su lugar en el código:

1. **Nivel 3 permite no repreguntar.** "up to two follow-ups" (`personas.ts:308`) es un techo sin piso. Nivel 2 sí obliga ("Change topic only after that follow-up is answered", `personas.ts:299`): hoy Nivel 2 es más estricto que Nivel 3 en repreguntas.
2. **El orden de decisión por turno deja la repregunta tercera.** En `buildInterviewSession` (`src/lib/llm/voice-tutor-session.ts:352`): (a) respuesta vaga, (b) curveball cada tres preguntas, (c) repregunta si la anterior abrió tema, (d) tema nuevo. Con 4 curveballs en Nivel 3 (`personas.ts:307`), (b) le gana a (c) seguido; y (a) depende de que el modelo juzgue "vaga" una respuesta larga y fluida.
3. **El presupuesto empuja a cubrir, no a cavar.** "After about 12 questions in total (follow-ups and curveballs included)" (`voice-tutor-session.ts:365`) contra un banco, unas respuestas preparadas y 4 curveballs en el mismo prompt: con 12 turnos para una lista más larga, el modelo recorre la lista. La sesión lo muestra: 10 temas distintos en 11 preguntas.
4. **Nadie lleva la cuenta.** El modelo de audio no tiene contador: no sabe cuántas preguntas lleva, cuántas fueron repregunta ni qué temas del banco salieron. Lo único que cuenta el runtime hoy es respuestas de 4 palabras o más, para el cierre (`src/lib/interview/early-close.ts:27-29`).
5. **El hueco no tiene dueño.** El prompt de Guiada lista lo que el candidato no hizo (`learnerForPrompt`, `voice-tutor-session.ts:341`) solo para "ask for the concrete case" si lo afirma en pasado. No hay regla de volver sobre un requisito esquivado. La de Llamada real sí existe ("you come back to a requirement the candidate went around", `personas.ts:310`) pero es una frase del prompt sin memoria detrás.
6. **El corte de los 10 minutos borra el hilo fino.** A los 600 s el socket cerró con 1011 y la sesión siguió en una conexión nueva sembrada con texto (`use-voice-session.ts:1171-1239`). Lo que el modelo "tenía pensado" no viaja; solo la charla.
7. **Llamada real: el cierre a los 6 min.** Su final era "When you have covered what you need" (`voice-tutor-session.ts:466`), sin mínimo. `fb459b7` lo frena con el mismo `endGate` que Guiada (12 respuestas en Nivel 3, `interview-mode.tsx:83-91`). Funciona, pero cuenta respuestas, no cobertura: una llamada real puede tener 12 "sí, claro" de logística y cerrar sin haber tocado el stack.
8. **Llamada real sin banco ni respuestas preparadas: es a propósito y lo mantengo.** El dueño lo pidió el 2026-11-23 (`voice-tutor-session.ts:399-420`) y la pantalla lo promete ("El entrevistador ve solo el aviso y su papel", `interview-mode.tsx:158`). El problema no es que el modelo no las vea: es que nadie le dice qué requisito del aviso falta tocar. Eso lo puede saber el runtime sin que el entrevistador "lea" las respuestas.

Lo que no pude verificar desde el repo: cuántas preguntas tiene el banco de la lección de Josda y qué dureza tiene la persona Josh (los dos viven en la base). El punto 3 se confirma o se cae con ese número.

## 2. Estado del arte, corto

- Los entrevistadores LLM publicados separan **estado** y **generación**: "LLM-as-an-Interviewer" controla al entrevistador en dos etapas, seguir el estado y usar un prompt por estado (https://arxiv.org/pdf/2412.10424); el sistema de entrevistas de carrera de arXiv 2412.16943 lleva slots, repregunta para llenar los vacíos y cierra por cobertura (80 % de slots) o por tope de turnos (https://arxiv.org/html/2412.16943v1); ERICA dispara la repregunta por regla (respuesta corta o sin palabras clave) (https://arxiv.org/pdf/2412.09867).
- Conversate (19 participantes): las repreguntas adaptadas a lo que dijo el candidato son lo que hace sentir real el simulacro (https://arxiv.org/html/2410.05570v2).
- Trazas de agentes de voz: LiveKit y Pipecat emiten spans OpenTelemetry por etapa del pipeline (https://docs.livekit.io/testing/observability/tracing.md, https://docs.pipecat.ai/api-reference/server/utilities/opentelemetry.md); el "turno" como unidad lo agregan herramientas aparte. No encontré una convención publicada para un modelo audio a audio sin pipeline: ahí el turno y su "por qué" los tiene que escribir la aplicación.
- De la casa: el coding mock ya es este patrón (el runtime tiene reloj y ojos, el modelo recibe notas de texto que nunca lee en voz alta, `src/lib/coding/mock-runtime.ts:1-33`), y la landing del dueño manda en cada turno una nota con movidas, nunca frases.

Conclusión: estado en el runtime, voz y palabras en el modelo. Es lo que ya funciona en el coding mock.

## 3. Mejora 1: la agenda del entrevistador (recomendación)

**El runtime lleva la agenda y le dice al modelo la próxima movida; el modelo elige las palabras.** Un módulo puro, `src/lib/interview/agenda.ts`, sin DOM ni red.

### 3.1 Lo que lleva (el libro)

- Turnos del entrevistador que fueron pregunta, y de cada uno: la movida que el runtime pidió, y lo que el runtime leyó en el texto (pregunta del banco tocada, por palabras de `ask` y `tests`; hueco nombrado).
- Contadores: preguntas, repreguntas, curveballs, presiones, vueltas a un hueco.
- Temas del banco ya tocados y pendientes.
- Huecos (`learner.gaps` de la lección y, en Llamada real, las tecnologías del aviso que el candidato no tiene): `sin tocar`, `preguntado`, `esquivado` (se preguntó y la respuesta no lo nombra ni admite no tenerlo), `admitido`, `apretado`.
- De la última respuesta: largo en palabras, si fue vaga (muletillas, ningún número ni nombre propio, menos de N palabras), si nombró el tema preguntado.

Todo sale de la transcripción que la sesión ya tiene (`session.transcript`). Es lectura por palabras, barata y con errores conocidos: por eso decide la **estructura** (qué clase de pregunta toca) y nunca el contenido.

### 3.2 La movida (reglas en orden, por nivel)

| Movida | Cuándo | Nivel 1 | Nivel 2 | Nivel 3 |
|---|---|---|---|---|
| `press` | la respuesta fue vaga o esquivó lo preguntado | 1 vez en total | siempre, 1 por tema | siempre, hasta 2 por tema |
| `return_to_gap` | hay un hueco `esquivado` hace 2 o más preguntas | nunca | 1 vez | cada hueco esquivado, una vuelta |
| `follow_up` | la pregunta anterior abrió tema | nunca | 1 por tema | 1 por tema, 2 si la respuesta trajo un número o un mecanismo |
| `gap` | queda un hueco sin tocar y ya pasó un tercio | no | 1 | todos |
| `curveball` | queda una y ninguna de las últimas tres lo fue | sí | sí | sí |
| `new_topic` | lo demás | sí | sí | sí |
| `close` | preguntas del nivel cumplidas y sin hueco esquivado pendiente | | | |

Piso medible: en Nivel 3, al menos 5 de 12 preguntas son `follow_up`, `press` o `return_to_gap`; en Nivel 2, 4 de 10. El piso sale de la tabla, no de un contador aparte.

### 3.3 La nota (qué recibe el modelo)

Una nota corta por pregunta, en inglés, con la movida y el porqué en hechos, nunca una frase para decir:

```
[Interviewer's private note · not from the candidate · never read aloud]
Asked so far: 5 of 12. Follow-ups: 1. Not yet touched: AWS deploy, testing.
After the candidate's next answer, your move: FOLLOW UP on that answer, on their own words (edge case, failure mode or the why).
If that answer is vague or goes around the question, press on it instead: ask for the exact missing thing.
```

`return_to_gap` dice el hueco y el hecho ("you asked about AWS two questions ago and the answer did not say what they have run there"), no cómo preguntarlo. Para no volverse robótico: una movida, no un guion; el modelo conserva (a) "si fue vaga, apretá" por su cuenta; nunca dos `return_to_gap` seguidos; y la nota no se manda en el saludo, la charla ni el cierre.

### 3.4 Cuándo se manda

En el `turnComplete` del turno del entrevistador (`onModelTurnComplete`, `use-voice-session.ts:1271`), con `sendText(nota)` sin pedir respuesta (`turnComplete: false`, `src/lib/voice/gemini-live.ts:596-600`). Por qué ahí:

- Gemini manda el audio más rápido que el tiempo real: cuando llega `turnComplete` la pregunta todavía suena y el candidato no empezó a hablar (`docs/tutor/02-arquitectura.md:274`). Es el momento quieto que el coding mock busca con `quietToSend` (`mock-runtime.ts:73`).
- Texto con `turnComplete: false` no genera ni se cobra al llegar y el turno siguiente lo lee (`docs/tutor/02-arquitectura.md:102`).
- Texto mandado mientras el candidato habla se asoció a sesiones sordas (3 de 8 contra 2 de 20, `docs/research/voice-probe/coding-mock-deaf.md`): por eso nunca después.

Consecuencia: la movida se decide **antes** de oír la respuesta. Por eso es condicional ("seguí; si es vaga, apretá") y el libro corrige con un turno de atraso (lo que el modelo realmente hizo en la pregunta N se lee cuando termina de decirla).

Tras una reconexión (`onReconnected`), la última nota se manda de nuevo con el estado del libro: el hilo fino sobrevive al corte de los 10 minutos (causa 6).

### 3.5 Cambios de prompt que acompañan

- Nivel 3: sacar "up to" (piso, no techo) y dejar la mecánica al runtime: "Your private notes tell you which kind of question comes next; follow them".
- El orden (a) a (d) de `voice-tutor-session.ts:352` se reemplaza por: (a) vaga o esquiva: apretá; (b) lo que diga la nota. Los curveballs quedan en el prompt con sus puntos (el modelo necesita el texto), pero cuándo salen lo dice la nota.
- "After about N questions" se va: el cierre lo pide la nota (`close`) y lo sigue custodiando `endGate`.
- Subir `INTERVIEW_PROMPT_VERSION` (`voice-tutor-session.ts:52`).

### 3.6 Llamada real

Sin banco ni respuestas preparadas en el prompt (se mantiene, causa 8). La agenda corre con otra lista: los temas de `REAL_CALL_COVERS` por tipo de entrevistador (`voice-tutor-session.ts:390-394`) y, como huecos, lo que el aviso pide y `learner.gaps` dice que no tiene. La nota no dice "preguntá X de la respuesta preparada": dice "the posting lists AWS and the call has not touched it". El cierre deja de contar respuestas: `endGate` rechaza hasta que los temas obligatorios del nivel estén tocados (o el candidato pida cortar), con un tope de rechazos (2) para no atrapar la llamada.

## 4. Mejora 2: trazabilidad (recomendación)

### 4.1 Qué hay hoy y qué falta

| Dato | Hoy | Falta |
|---|---|---|
| Lo que se dijo | `voice_transcripts` por `client_seq` | nada |
| Reporte y lectura | `interview_reports` (`reading`, `report`, estilo, persona, nivel; `src/app/api/interview/report/route.ts:108-120`) | nada |
| Línea de tiempo del cliente | `voice_sessions.client_diag` (`session-timeline.ts`): socket, GoAway, reconexiones, primer audio | llega solo con `/session/end`: una pestaña que muere la pierde |
| Configuración | `promptVersion`, modelo, largo del instruction (`use-voice-session.ts:1468-1471`) | persona, estilo, nivel, curveballs sorteados (son al azar, `pickCurveballs`), el instruction entero o su hash |
| Cierres rechazados por el gate | solo `log.info` en el navegador (`use-voice-session.ts:872`) | no queda en ningún lado |
| Idioma perdido | se calcula al dibujar (`interview-mode.tsx:118-122`) | no queda |
| Notas que el runtime mandó | el tipo `notes_injected` existe y nadie lo marca | texto y momento de cada nota |
| Por qué de cada pregunta | nada | todo |
| Logs del servidor | Vercel Hobby, 1 hora; `/api/voice/session/event` no guarda nada (cabecera de su `route.ts`) | persistencia |

`client_diag` está saneado a propósito: números y códigos cortos, nunca texto de la charla (`src/lib/voice/session-diag.ts:27-41`: 12 claves por evento, 120 caracteres). Sirve para códigos, no para el instruction ni las notas.

### 4.2 El "por qué" del modelo: las tres opciones

| Opción | Qué da | Costo y riesgo | Veredicto |
|---|---|---|---|
| (a) tool `note_turn` antes de cada pregunta | la intención declarada por el modelo | En 3.8 Live una llamada a mitad de la voz termina la respuesta en esa palabra (44 de 44) y una respuesta `SILENT` antes de la primera palabra deja el turno mudo (`docs/tutor/02-arquitectura.md:105`; `src/lib/interview/turn-notes.ts:14-22` ya la descartó por eso). `WHEN_IDLE` abre otra generación: más silencio antes de cada pregunta. Y lo declarado es una racionalización, no el razonamiento. | No |
| (b) etiquetado posterior con la lectura | qué fue cada turno (hoy: clase, tema, pregunta del banco, líneas que lo contestan; `call-reading.ts:301-325`) | Cero en la llamada; ya se paga para el reporte. Dice el qué, no el porqué. | Sí, como verificación |
| (c) el runtime decide la movida | el porqué exacto: la regla que disparó y los contadores de ese momento | El de la mejora 1. El porqué es del runtime, no del modelo: hay que medir si obedeció. | Sí, como fuente |

**Recomendación: (c) más (b).** El runtime registra por pregunta `movida pedida + regla + contadores`; la lectura posterior etiqueta lo que el modelo hizo (se le agrega un campo `move`: `new_topic | follow_up | press | return | curveball`, juzgado contra la respuesta anterior) y la traza muestra las dos columnas y si coinciden. "Pedido contra hecho" es además la métrica de la mejora 1.

### 4.3 Dónde se guarda

**Capa 1 · sin cambio de esquema (sale con un push):** dentro de `client_diag`, como códigos:
- hechos: `persona`, `style`, `depth`, `instructionHash`, `curveballs` (ids), `agenda` (versión);
- eventos nuevos: `end_refused` (respuestas, preguntas del nivel), `lang_lost`, `agenda_move` (n de pregunta, movida, regla, contadores, id del tema), y `notes_injected` marcado de verdad.

**Capa 2 · tabla nueva `voice_session_traces` (Convex, esquema y deploy del dueño):** una fila por sesión, escrita al empezar y completada durante la llamada, así una pestaña que muere no pierde nada:
- `setup`: estilo, persona, nivel, versión de prompt, modelo, voz, curveballs;
- `instruction`: el system instruction entero y su hash (el mismo hash viaja en `client_diag`);
- `notes`: cada nota del runtime con su texto y su `t`;
- `events`: lo que hoy solo va al log por `/api/voice/session/event` (cierres de socket, GoAway, handover), que así deja de depender de la hora de Vercel.
Acceso como `voice_transcripts`: solo el dueño de la sesión. La charla ya se guarda en texto, así que guardar el prompt no cambia qué clase de dato hay en la base.

### 4.4 Cómo se mira

1. **Primero el CLI**: `npx tsx scripts/print-voice-session.ts <sessionId>` imprime una sesión entera en orden: cabecera (configuración, duración, tokens), y una línea de tiempo que intercala transcripción, eventos del runtime (movida pedida, cierre rechazado, socket, reconexión, idioma perdido), y por cada pregunta la etiqueta de la lectura y el puntaje del reporte. El armado es un módulo puro (`src/lib/voice/session-trace.ts`) con test; el script solo lee y llama.
2. **Después la página**: `/sessions/[id]` en Jarre con el mismo módulo, enlazada desde el reporte ("ver la llamada"). Línea de tiempo vertical, la columna "pedido / hecho" por pregunta.

## 5. Plan en rodajas

Cada una: un commit, su test, y cómo se ve en la app real.

| # | Rodaja | Test | Verificación real |
|---|---|---|---|
| 1 | Traza capa 1: hechos de la sesión (`persona`, `style`, `depth`, `instructionHash`, `curveballs`) y eventos `end_refused` y `lang_lost` en `client_diag` | `session-timeline.test.ts`, test del hash | Una entrevista Nivel 1, dejar que intente cerrar temprano; `client_diag` de esa sesión trae `end_refused` con la cuenta |
| 2 | `agenda.ts`: libro, movida y nota, puro | `agenda.test.ts`: los turnos de `836f99c5` reproducidos dan 5 o más movidas de cavar en 12; nunca dos vueltas seguidas; Nivel 1 casi no repregunta | ninguna (no está cableado) |
| 3 | Cablear la agenda en Guiada: nota en `onModelTurnComplete`, reenvío al reconectar, evento `agenda_move`; prompt de Nivel 3 y versión | test del prompt, test del hook de agenda | Una entrevista Nivel 3 con Gemini real: contar repreguntas y la vuelta al hueco; ningún turno mudo; primer sonido sin cambio |
| 4 | `session-trace.ts` y el CLI | `session-trace.test.ts` con una sesión de fixture | `npx tsx scripts/print-voice-session.ts <id>` sobre la sesión de la rodaja 3 |
| 5 | Lectura con `move` por turno ("pedido contra hecho") | `call-reading.test.ts`; `replay-interview-report.ts --from` sobre una corrida guardada | el CLI muestra las dos columnas |
| 6 | Agenda en Llamada real: temas del aviso y cierre por cobertura | `agenda.test.ts`, `early-close.test.ts` | Una Llamada real Nivel 3: no cierra sin tocar stack; pregunta por AWS como figura en el aviso |
| 7 | Capa 2: tabla `voice_session_traces`, ruta y escritura durante la llamada | `tests/convex/voice.test.ts` | cerrar la pestaña a mitad de una llamada: la fila tiene instruction, notas y eventos |
| 8 | Página `/sessions/[id]` | test del componente con el fixture | abrirla desde el reporte |

La 3 y la 6 necesitan una llamada real cada una antes de publicarse: nada de esto está validado hasta que una llamada lo muestre.

## 6. Qué se mide antes y después

Con la traza (rodajas 1 y 4) y la lectura:

- Repreguntas (`follow_up + press + return`) sobre preguntas totales, por nivel. Antes: 1 de 11 en `836f99c5`. Objetivo Nivel 3: 5 de 12 o más.
- Huecos esquivados que recibieron una vuelta. Antes: 0 de 1 (AWS). Objetivo: todos.
- Temas distintos por llamada (cavar baja este número: es esperado).
- Obediencia: movidas pedidas que la lectura confirma. Objetivo: 80 % o más; debajo de eso, la nota está mal escrita.
- Lo que no puede empeorar: turnos mudos (0), primer sonido tras la respuesta (p50 de `first_audio` contra `input_first` en `client_diag`), sesiones sordas (`deaf_restart`), tokens por turno (`usage.maxPrompt`).
- Cierres rechazados por llamada (`end_refused`): hoy invisible.

## 7. Riesgos

- **La nota llega tarde y cae sobre la voz del candidato.** Se manda en `turnComplete`, con la pregunta sonando; si el candidato corta la pregunta y empieza a hablar, esa nota se descarta (no se manda a destiempo). Medir `deaf_restart` antes y después.
- **Robótico.** Si cada tema nuevo trae exactamente una repregunta, se nota el patrón. La tabla ya varía por contenido (1 o 2 según lo que trajo la respuesta) y el modelo conserva el "si fue vaga, apretá". Si igual se nota: sortear 1 de cada 4 temas sin repregunta.
- **La lectura por palabras se equivoca** (el reconocedor escribió "estate" por "state"): un hueco puede quedar como esquivado sin serlo y recibir una vuelta de más. Es el error barato: una pregunta extra sobre el hueco. El vocabulario de la llamada (`callVocabulary`, `learner.ts:140`) ya tiene las formas mal oídas y la agenda lo usa.
- **El modelo lee la nota en voz alta.** El coding mock manda notas así hace semanas sin ese problema; el prompt lo prohíbe y el test del prompt lo guarda. Si pasa, queda en la transcripción y la traza lo muestra.
- **Tokens.** Cada nota (unos 60 tokens) queda en el contexto y se relee en cada turno: 12 notas son unos 700 tokens al final, contra un instruction de miles. Menor.
- **`client_diag` tiene tope** de 300 eventos y 40 claves planas (`session-timeline.ts:16`, `session-diag.ts:24`): la capa 1 suma unas 6 claves y unos 15 eventos por llamada. Entra; la capa 2 es la que escala.
- **Esquema de Convex cerrado** (`convex/tables/voice.ts:6-7`): la capa 2 es decisión y deploy del dueño.

## 8. Implementado (2026-12-09, en local, sin push ni deploy)

Todo con `npx tsc --noEmit -p tsconfig.json` y `npx vitest run` en verde, también sobre `HEAD` en un checkout limpio. Nada se probó en un navegador ni contra Gemini real: está implementado, no validado.

| Rodaja | Commit | Qué cambia | Para publicarlo |
|---|---|---|---|
| 1 · traza capa 1 | `8c0e891` | `client_diag` guarda `persona`, `style`, `depth`, `interviewMode`, `curveballs` (los sorteados) e `instructionHash` (`src/lib/voice/text-hash.ts`); eventos `end_refused` (con respuestas y preguntas del nivel) y `lang_lost` | push |
| 2 · agenda | `fa72c33` | `src/lib/interview/agenda.ts` y sus 13 tests | push (sin efecto sola) |
| 3 · agenda cableada en Guiada | `347730a` | Tras cada pregunta del entrevistador la página manda la nota con la próxima movida y marca `agenda_move`; el prompt de Guiada tiene la sección "Your private notes" y Nivel 3 dice "one or two follow-ups"; versión `interview-2026-12-09-agenda` | **una llamada real Nivel 3 antes del push** |
| 4 · CLI | `503f039` | `npx tsx scripts/print-voice-session.ts <sessionId>`; `src/lib/voice/session-trace.ts`; consulta de servicio `voice.sessionTrace` | push y deploy de Convex |
| 7 · traza capa 2 | `91d55cb` | Tabla `voice_session_traces`, `voice.saveTrace`, `POST /api/voice/session/trace`; el hook guarda el instruction entero al conectar y cada nota de `sendText` (agenda, cierre rechazado, notas del coding mock); el CLI las muestra (`--notes`, `--instruction`) | push y deploy de Convex (esquema: tabla nueva, aditivo) |

Lo que cambió respecto del diseño de arriba:

- **Las movidas** quedaron en seis (`new_topic`, `follow_up`, `gap`, `return_to_gap`, `curveball`, `close`). `press` no es una movida planeada: la respuesta todavía no existe cuando se manda la nota, así que toda nota termina con "si la respuesta es vaga o esquiva, apretá". La pregunta sobre un hueco recibe su propia repregunta (`opened_gap`: "si no lo hizo, lo más cercano que corrió o cómo llegaría; si dice que sí, el caso concreto").
- **Cavar le gana a la cantidad de curveballs.** Un curveball o un hueco abre solo después de un tema común. Con respuestas largas, un Nivel 3 de 12 preguntas da: tema, 2 repreguntas, curveball, 2 repreguntas, tema, repregunta, hueco, repregunta, vuelta al hueco, tema: 7 de 12 cavan y sale 1 curveball de los 4 que promete el selector ("tira cuatro sorpresas", `personas.ts:305`). Decisión del dueño: o se acepta y se cambia ese texto, o se suben las preguntas del Nivel 3.
- **Tras una reconexión no se reenvía la nota**: mandarla en ese momento puede caer sobre la voz del candidato. La agenda se recalcula de la transcripción, así que la pregunta siguiente ya trae su nota; una pregunta queda sin nota.
- **El cierre sigue siendo el de `fb459b7`** (cuenta respuestas). La movida `close` solo avisa.
- **La pestaña que muere** ya estaba cubierta para `client_diag` por `src/lib/voice/diag-checkpoint.ts` (la página siguiente lo manda); la tabla 4.1 lo daba por perdido. La capa 2 igual escribe durante la llamada.
- **`/api/voice/session/event` sigue sin guardar**: los cierres de socket y las reconexiones están en la línea de tiempo de `client_diag`, que el CLI intercala.

Sin hacer: 5 (la lectura etiqueta `move`: cambia el prompt de DeepSeek y necesita una corrida paga para medirlo), 6 (agenda y cierre por cobertura en Llamada real: conviene después de ver la nota funcionar en una llamada Guiada) y 8 (la página `/sessions/[id]`).

Cómo se verifica la 3 en la app real: Simulacro de entrevista, Guiada, Nivel 3, una llamada entera. Tiene que pasar: cada tema nuevo recibe al menos una repregunta sobre tus palabras; si esquivás el hueco de la lección, vuelve sobre él una vez; ningún turno mudo y el entrevistador nunca dice nada de una "nota". Después, `client_diag.events` de esa sesión trae un `agenda_move` por pregunta.
