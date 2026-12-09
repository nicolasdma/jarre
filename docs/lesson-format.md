# Lesson format

A lesson is a hand-written resource loaded from one JSON file: concepts with their study section, inline quizzes, open questions and review cards, plus spoken-English **drills** for the Practice view.

```
npx tsx scripts/seed-lesson.ts <lesson.json> [--user <uuid>] [--tts] [--dry-run] [--enroll | --no-enroll]
```

- `--dry-run` validates the file (schema, quiz headings, audio files) and writes nothing.
- `--user` picks whose progress is set; without it the loader uses the most recently active row of `user_profiles` and prints the candidates.
- `--tts` generates audio for drills that have none (Gemini TTS, see below). Off by default: it calls a paid model.
- `--enroll` / `--no-enroll` override the lesson's `enroll_cards` (see below).

The schema lives in `src/lib/lessons/lesson-format.ts` (Zod); a minimal example is `scripts/fixtures/sample-lesson.json`.

## Top level

| Field | Type | Notes |
|---|---|---|
| `id` | slug | Resource id. Prefix with the track's topic (`interview-…`) so it never collides. |
| `track` | `ai` \| `travel` \| `aventura` \| `entrevistas` \| `ana` | Library tab where it appears. Every interview lesson goes to `entrevistas`, by phase: `'1'` real interviews, `'2'` your projects, `'3'` calls and sales, `'4'` videos and presentations, `'5'` fictional jobs (`content/mock-jobs`), `'6'` technical topics. `ana` (tab "Culona 🍑") holds Ana's lessons, phase `'1'` data integrity (ALCOA+). |
| `phase` | `'0'`…`'11'`, `'1.5'` | Default `'1'`. Unlocking only depends on prerequisite concepts, and lesson concepts are never prerequisites, so any phase is unlocked; `'0'` and `'11'` are hidden in the AI library. |
| `title`, `description` | string | Shown in the library and the learn view. |
| `language` | string | Language of the sections. Default `es`. |
| `enroll_cards` | boolean, optional | Default `true`: seeding raises the owner's `concept_progress` to 1 and enrolls the cards in the review deck. A **content pack** (extra material for the feed, e.g. `3y-health-tecnica-repaso`) sets `false`: its cards stay in the lesson and the feed, and the owner's progress and deck are not touched. |
| `activate` | object, optional | Stored in `resources.activate_data`: `{ summary, sections: [{number,title,description}], keyConcepts: [], insight }`. |
| `concepts` | array, ≥ 1 | One study section each, in order. |
| `interview` | object, optional | Interview mock: the situation and the lesson's own interviewers. See below. Stored in `resources.interview`; `null` clears it. |
| `drills` | array | Practice items, ordered by `priority`. |

## Concept

| Field | Notes |
|---|---|
| `id` | Concept id **and** slug. Must be globally unique: use a prefix (`interview-supabase-rls`), because concepts with the same slug are shared across tracks. |
| `name`, `definition` | `concepts.name`, `concepts.canonical_definition`. |
| `section.title`, `section.markdown` | One `resource_sections` row. Write headings as `## Heading`: the loader rewrites them to `**Heading**`, the form the learn view splits on (`src/lib/markdown-splitter.ts`). |
| `quizzes[]` | Inline quizzes shown inside the section. |
| `open[]` | `question_bank` rows (`format: 'open'`), scoped to the section. |
| `cards[]` | `concept_cards` rows for the review deck. |

### Quiz

```json
{ "format": "mc", "after_heading": null, "question": "…", "options": ["…","…","…","…"], "correct": 1, "explanation": "…" }
{ "format": "tf", "after_heading": "Qué es", "question": "…", "correct": false, "explanation": "…" }
```

- `correct`: mc → 0-based index into `options` (stored as `options: [{label:'A',text}]`, `correct_answer: 'B'`); tf → boolean (stored as `'true'`/`'false'`, `options: null`).
- `after_heading`: a heading of the section (with or without `##`, case-insensitive); `null` puts the quiz at the end of the section. The section needs at least one heading.
- Optional `justification_hint`.

### Open question

`{ "question": "…", "expected_answer": "…", "difficulty": 1-3, "type": "definition" }` (`type` optional, any `question_bank_type`).

### Card

`{ "type": "recall", "front": "…", "back": "…", "difficulty": 1 }` → `front_content: {prompt}`, `back_content: {definition}`.
Other card types (`fill_blank`, `true_false`, `connect`, `scenario_micro`) take `front`/`back` as the stored objects; copy the shapes from `scripts/seed-concept-cards.ts`.

## Drill

```json
{ "id": "01-presentacion", "title": "Tu presentación", "priority": 1, "text_en": "…", "text_es": "…", "audio": "/abs/path.m4a", "concept": "interview-call-playbook" }
```

- `id`: letters, digits, `-`, `_` (case kept, it is also the audio file name).
- `text_en` may mark breaths with a slash between spaces (`six years, / five of them`): shown as written, skipped by Copiar and Repetir, and read as a comma by `--tts`. Each stretch between marks is a **phrase**: Frase por frase plays one phrase, stops, and listens to and scores only that phrase (a drill without marks goes sentence by sentence).
- `segments` (optional): where each phrase sits in the audio, in seconds, `[{ "start": 0, "end": 2.38 }, …]`, one per phrase, in order, not overlapping (validated). Rarely written by hand: `npx tsx scripts/align-drill-segments.ts <lesson.json>` measures them locally (mlx_whisper word timings, each cut snapped to the silence between the phrases in the audio itself) and writes `<audio name>.segments.json` next to each audio; the seed uses that file when it was made from the drill's current text and this exact audio file (sha1), else the drill has no timings. Stored in `lesson_drills.segments`. Without timings Frase por frase cuts at the pauses it finds in the audio and says the cuts are approximate. Re-run the aligner after re-recording a drill or editing its text.
- `concept` (optional): the lesson concept the drill practices; the learn view shows it under that section. Without it the drill goes in the last group, "De memoria" (the plan by heart, useful phrases). Stored in `lesson_drills.concept_id`.
- Audio is looked up in this order: `audio` (absolute, `~/`, or relative to the JSON), then `<json dir>/audios/<id>.m4a`, then, with `--tts`, generated into that same path. A drill with no audio still loads: the practice page reads it with the browser's en-US voice (speechSynthesis), labelled "voz del navegador", until a re-seed adds the recording.
- Audio is uploaded to Convex file storage under the path `<lesson id>/<drill id>.m4a` (`lesson_audio`, `convex/files.ts`); a file whose bytes are already stored is not sent again. Any signed-in, allow-listed user gets its URL, which does not expire.
- TTS: `gemini-3.8-flash-tts`, voice `Charon`, calm American English at a learner's pace (`src/lib/llm/gemini-tts.ts`), PCM converted to m4a with `ffmpeg`, 20 s between calls (the key's per-minute quota answers 429 after ~20 fast calls).

## Interview

The practice page's **Entrevista** tab runs a voice mock interview in English on the lesson: an interviewer asks one question at a time and never evaluates out loud; the only feedback is the written report after the call (see **The report** below). The learner picks the interviewer and a depth (1: direct questions and one curveball; 2: at least one follow-up on the learner's own words per topic and two curveballs; 3: up to two follow-ups, cuts in on vague answers, four curveballs). Every lesson gets six default interviewers (`src/lib/interview/personas.ts`: curious recruiter, tech lead, demanding expert, worried client, skeptical client (tough), relaxed founder) and a default bank of curveballs (price, showing code, AI use, going off the platform, getting sick, agencies, NDA and IP, daily calls); a lesson adds its own, or replaces a default by `id`:

```json
"interview": {
  "context": "A first video call on Zoom, booked through Upwork. …",
  "default_persona": "nathalie",
  "personas": [
    { "id": "nathalie", "name": "Nathalie", "label": "Nathalie (founder de Acme)", "blurb": "…",
      "role": "the founder of Acme, hiring the developer for her platform",
      "tone": "relaxed and friendly, … but she listens for details",
      "focus": "…", "pushback": "…", "technical": "medium", "toughness": "standard" }
  ],
  "key_terms": [
    "Palley Park",
    { "term": "Supabase", "heard_as": ["super base", "super bass"], "say": "SÚ-pa-beis", "ipa": "ˈsuːpəbeɪs" },
    { "term": "45/55", "heard_as": ["forty five fifty five"], "speak": "forty-five fifty-five" }
  ],
  "questions": [
    { "id": "signed-links", "kind": "core", "tests": "interview-signed-urls", "drill": "03-links-120-segundos",
      "ask": "How do you make sure a panel link does not stay valid forever?",
      "key_points": ["each link expires 120 seconds after it is signed: no global timer", "…"],
      "misconceptions": ["\"the links expire every two minutes\", as if a timer rotated all links: …"] },
    { "id": "milestones", "kind": "must_know", "drill": "00-los-6-hitos-de-memoria", "…": "…" },
    { "id": "cb-refund", "kind": "curveball", "tests": "interview-ledger-split", "…": "…" }
  ]
}
```

- `context`, `role`, `tone`, `focus`, `pushback` are written in English: they go into the model's prompt. `label` and `blurb` are what the picker shows.
- `technical`: `low` (asks you to explain simply), `medium`, `high` (expects the mechanism and the terms).
- `toughness`: `standard` (default) or `tough`: cuts in on vague answers ("Sorry, be specific: how many seconds?"), one more curveball, praise only for complete answers.
- `key_terms`: the lesson's glossary, the names and terms the learner has to say so a native listener recognizes them. The report reads their `heard_as` to tell a misheard name from a wrong answer, and lists under "Decí claro" what the recognizer wrote instead (never scored). The drills' **Repetir** mode uses them too (`src/lib/practice/key-terms.ts`): an entry is the bare term, or an object with
  - `heard_as`: what the browser's recognizer writes when the term is said **well** (Chrome cannot be given a vocabulary: "Supabase" comes back as "super bass", 45/55 as "forty five fifty five"). Those count as said, marked with a dashed underline to check by ear. Only sound-alikes of words the recognizer cannot know: a real mispronunciation of a common word ("payroll" for paywall) stays a miss. The same letters with other spacing ("post back", "4555") count as the term without listing them.
  - `say`: Spanish-ear respelling, syllables with `-`, the stressed one in caps with its accent (`"PÉI-uol"`). Shown on tap and with "Mostrar pronunciación". Words that are not key terms take theirs from the dictionary in `src/lib/practice/pronunciation.ts`; a word in neither gets audio only.
  - `ipa` (US, no slashes) and `speak` (what the browser voice reads, when the written form misleads it).
- `context`: the situation (the company, the role, the call), never the learner: what the learner has or has not done goes in `learner`.
- `learner` (optional): what is true about the learner, for the interviewer and the report (`src/lib/interview/learner.ts`):
  ```json
  "learner": {
    "facts": [{ "id": "stack.inngest", "text": "Inngest (durable workflows) · where: Tisko · depth: light (prototype)", "names": ["Inngest", "Tisko"], "scope": "index", "source": "base:stack.inngest" }],
    "gaps":  [{ "id": "gap.temporal", "name": "Temporal", "text": "optional honest line" }]
  }
  ```
  `facts[].text` is one statement in English (at most 3000 characters, never cut: a long one is split at its source); `names` are the proper nouns and terms it carries (what a recognizer may garble), short names, never descriptions; `scope` is `lesson` (default: what the lesson's answers draw on) or `index` (a general list, such as every tool and where it was used); `never_say` (optional) are the wordings the author rules out for that fact: `{ "pattern": "1M users", "why": "1 million is characters, never users", "near": ["Palley Park"] }`, with `pattern` literal words (whole words, case folded) or, with `"regex": true` and `flags`, a JavaScript regular expression, and `near` the names of which one must be in the same answer (empty: wherever it is said); `gaps[].name` is what the learner has not done, as a name, and `text` its honest line. Ids are unique across facts and gaps (the seed refuses the lesson otherwise). Only facts about the learner go here, never a rule about how to say things. The guided interviewer gets the `lesson` facts and the gaps ("what the candidate can truthfully draw on": experience outside the list is asked about, never treated as false); the real-call interviewer gets only names (`callVocabulary` without the gaps: the glossary and the facts' names), so it hears a project name or "the guard" for what they are. The report reads every fact. What the learner says about their own work is true and the facts are never complete: a fact supports a claim (by id) and never goes against one by saying less than it. A claim about the learner's own experience is called false only against what the author explicitly rules out: a gap the claim names, or a fact's `never_say` wording that the claim and the answer say; anything else is "No lo pude verificar". A technical claim is called false only with at least three words quoted literally from the answer key or from a lesson section the report read. With no `learner` it never calls the learner's own experience false. The block goes to the browser with the lesson, like the drills: put in it only what the learner may say in an interview. The owner's lessons build it from the interview export of his knowledge base (`~/Desktop/demaria/50-aprender/entrevistas/_herramientas/aprendiz-desde-base.mjs`); Jarre knows nothing of any learner.
- `questions`: the answer key. `kind` is `core` (a main topic), `must_know` (scored item by item; its `drill` is the canonical answer, read from the lesson's drills) or `curveball` (unexpected but realistic; a few are drawn at random per interview). `tests` is a concept id or `deal` / `process`; `key_points` and `misconceptions` are English and go into the prompt; `drill` links the question to the drill to practice. A curveball with a default's `id` replaces it.
- `drill_asks` (optional): `{ "<drill id>": "the interviewer's English question" }`. What **Pregunta → respuesta** (and the feed's say-it card) shows for that drill; it wins over the `ask` of a question linked to the drill, and a drill with neither shows its title. The voice interviewer never asks these: only `questions` go into its prompt.
- The drills are the prepared answers; the sections are the reference for content.
- `mode` (optional): `interview` (default) or `presentation`, for a short talk to rehearse instead of a call. In a presentation the persona is the audience: it invites the learner to give the whole talk without interrupting (only "Mm-hm." if it must take a turn), then asks 3, 4 or 5 questions by depth (one more for a tough persona), judged silently as in an interview. The first item of `questions` is the talk itself (its key points are what the talk must cover); the written report judges it as the first entry and writes its summary in neutral Spanish. Only the lesson's own personas and curveballs are used, never the freelance-call defaults. The learn view calls the step "Simulacro". Example: `~/Desktop/demaria/50-aprender/presentaciones/2026-11-alcoa-plus/build-leccion-alcoa.mjs`.

### The report (2026-12-08)

After the call, `POST /api/interview/report` (`src/lib/interview/run-report.ts`) writes the closing in four steps; design and the case that motivated it in `docs/research/2026-12-08-evaluador-entrevistas.md`:

1. **Reading** (one call to the evaluation model, `src/lib/interview/call-reading.ts`, `TOKEN_BUDGETS.INTERVIEW_READING`): what every interviewer turn was (`question`, `statement_expects_confirmation`, `statement_informs`, `small_talk`, `logistics`, `closing`), which key question it matches (`same_question` or `same_topic`), which candidate lines answer it, and where the speech recognizer wrote something other than what was said (a project name heard as a common word, "Vanguard" for "the guard").
2. **Settle** (code): a repair stands only when what was heard is in the line as whole words, what was meant is a name the call carries (glossary, facts, gaps), words of a drill or of another line, the two sound alike (`sounds-alike.ts`) or the glossary lists the heard form, and the swap cannot change what was said: refused when what was heard is itself a name of the call or one contains the other (`swaps_names`: Redux for Redis, Preact for React), when a negation or a number is involved (`changes_meaning`), or when it is too short to tell (`too_short`). A swap that does not sound alike is refused too (a content change, not a recognition fix); one that sounds like nothing the call carries becomes `[unclear: "…"]` (one per line), which neither adds nor subtracts. Only `question` turns with an answer are scored (`SCORED_KINDS`); only keys the lesson has reach the next step, and only the sections those keys test, whole. A turn that ends asking about the call itself (questions about the format or the time, "any questions before we start?", readiness, the connection) is `logistics` whatever the reading called it (`isCallLogistics`). A question whose answer did not reach the transcript is `unheard` and is not scored: no word of it left in English once fillers and other-language words are out ("É, isso." for half a minute of English), or a short line (15 words at most) that says the exchange broke ("I just told you. What's going on?") or that the reading flags as not an attempt to answer; the same question asked again right after is the same question (`repeats`).
3. **Judgement** (one call, `src/lib/interview/report.ts`, `TOKEN_BUDGETS.INTERVIEW_REPORT`) on the text the candidate meant, never the raw transcript: per question whether it was direct and concrete, the 1 to 3 points that question as asked needs (a must-know asked as such: its whole canonical list), what would only add, an order problem (never for saying a gap first when the question asks directly about something not done), and every claim with a verdict (`supported`, `unverified`, `doubtful`, `contradicted`, `overclaim`) and the ids behind it (facts, gaps, the key, or `section:<concept_id>`).
4. **Close** (code): the score from fixed anchors (`settleScore`: 3 direct, concrete, all essential, nothing false; 2 one essential missing, nothing concrete or an order problem; 1 more than half missing or generic; 0 did not answer; a false claim caps it), `total`/`max` over scored questions only. A point counts as said only when every proper name it carries is in the answer (the proper names the model gave and the technical names the point writes: an acronym, a word with a capital inside, a dotted name; a glossary sound counts), unless the interviewer's own question already said the name. An acronym also counts spelled out or in the candidate's own plain words, quoted from the answer by the model ("patient data" for PHI: two words or more, literally in the answer, not reused for another name), except when it is a name of the learner's facts or gaps (a tool). A point that rests on an `[unclear]` span is left out. A question that names a gap of the learner carries no order problem. A claim called false without a cited item that goes against it is an own-experience claim to back ("No lo pude verificar") or, if technical, one to check ("Revisá esto", never scored). "Decí claro" comes from the accepted repairs; language notes that quote a repaired span or words never said are dropped. A question that was not heard is listed once in its place as "No se escuchó tu respuesta" (`unheard`: what the recognizer wrote, how many times it was asked), out of `total` and `max`, unless a later ask of it was answered (then it is scored there); `other_language_lines` counts the candidate lines that came back with words in another language (`src/lib/voice/transcript-language.ts`), and the report says so on top.

A model answer that cannot be settled whole (not the JSON asked for, more than one interviewer turn unlabeled, a scored turn left unjudged) is asked for once more, then the report fails and the learner is asked to try again: a slip never becomes a 0. The report is kept with its reading in the `interview_reports` table (Convex), and the same reading gives the real-call turn notes. `npx tsx scripts/replay-interview-report.ts --lesson <json> --transcript <call.json> [--expect <checks.json>] [--live | --from <dir>]` runs it on a stored call (paid only with `--live`; `--from` settles the raw answers a live run saved, for free; `--expect` checks the report against a case's list, `src/lib/interview/report-expectations.ts`).

### Real-call style, mock jobs and turn notes (2026-11-23)

Above the interviewer, the learner picks **how the call is** (`INTERVIEW_STYLES` in `src/lib/interview/personas.ts`):

- **Preguntas de la lección** (`guided`, the default): everything above, unchanged. One question per turn, chosen from what the candidate prepared: the drills and the answer key are in the prompt.
- **Llamada real** (`real-call`): the call as it happens at a real company (`buildRealCallSession` in `src/lib/llm/voice-tutor-session.ts`). Small talk first, then the interviewer frames the call; it presents the company, the client, the team and the role, sometimes for minutes in a row; it mixes questions with statements, some that need a yes and some that only inform, without saying which; it covers the process, the benefits, the logistics, the contract and the money (a recruiter) or the team, the work and every part of the stack in the posting (an engineer, `technical: high`); it asks in its own words, including what candidates rarely prepare and the stack the candidate does not have; it follows up and answers the candidate's questions in character. It never coaches or evaluates out loud; the written report stays. Its prompt carries **only the job and the persona**: `context`, `posting` and the persona's fields. No lesson sections, drills, answer key, curveballs or facts, since all of them come from what the candidate prepared; only the names the call may carry (`callVocabulary`), as what is left of having skimmed the CV. The prompt describes a manner and has no line to say (owner: "every time you put specific things in, something fails"; a test checks that the only quoted words are the end phrase). Depth sets how hard it presses (`INTERVIEW_DEPTHS[d].call`). The report judges questions with no entry in the key by what this question, for this job, needs to hear, and sees the posting.

Two optional keys of the block go with it:

- `posting`: the job posting as the company published it (English, markdown): role, stack, seniority, contract, pay, process, benefits.
- `default_style`: `guided` or `real-call`, the style the picker opens on.

**Mock jobs.** `content/mock-jobs/` has four fictional jobs (every company and person invented) for the real-call style, with no drills, cards or answer key: that is the point, nothing the interviewer asks comes from a prepared answer. The posting is also the lesson's only section, so the learn view shows it; a lesson with an interview block and no drills gets the steps Activate, Learn and Entrevista.

| Lesson | Role | Interviewers |
|---|---|---|
| `mockjob-pocketlark-games` | Senior HTML5 Game Developer through a staffing firm (Phaser, PixiJS, Node, WebSockets, Redis; B2B in USD) | recruiter Camila, lead game engineer Nikolai |
| `mockjob-kelvane-logistics` | Senior Backend Engineer, Go (AWS, EKS, Kafka, Terraform; employment through an EOR) | talent partner Rachel, engineering manager Tomasz (tough) |
| `mockjob-oakhollow-learning` | Senior Front-End Engineer (React 19, Next.js App Router, accessibility, GraphQL; hourly contractor) | recruiter Priya |
| `mockjob-threadmoss-ai` | Product Engineer, AI (Next.js, Python, LLMs, RAG, evals, pgvector; salary and equity) | head of talent Diego |

Seed one with `npx tsx scripts/seed-lesson.ts content/mock-jobs/<id>.json` (`--dry-run` validates only). `src/lib/lessons/__tests__/mock-jobs.test.ts` validates the four against the lesson schema.

**Turn notes.** After a real-call mock, every interviewer turn is labeled and the page offers **Descargar JSON** (`src/lib/interview/turn-notes.ts`, `src/components/practice/interview-turn-notes.tsx`). The labels are the report's reading of the call (step 1 above), so they arrive with the report: one classification per call. They are not written by a tool the interviewer calls during the call: on Gemini 3.8 Live a tool call in the middle of the voice ends the answer at that word (44 of 44 cases) and a silent tool response before the first word leaves the turn mute (`docs/tutor/02-arquitectura.md` §2), so a tool per turn would cut exactly the long turns this style wants. Text and times are the transcript's. The file (`turn-notes_<lesson>_<persona>_<first time>.json`):

```json
{
  "format": "jarre.interview-turn-notes",
  "version": 2,
  "exported_at": "2026-11-23T15:31:02.418Z",
  "labeled_by": "after-call-reading",
  "labels_error": null,
  "session_id": "<voice_sessions id>",
  "lesson": { "id": "mockjob-pocketlark-games", "title": "…" },
  "style": "real-call",
  "depth": 2,
  "interviewer": { "id": "recruiter-talvero", "name": "Camila", "role": "…" },
  "notes": [
    { "turn": 2, "line": 3, "started_at": "2026-11-23T15:00:07.000Z", "ended_at": "2026-11-23T15:00:12.500Z",
      "text": "the interviewer's words, as transcribed",
      "kind": "statement_expects_confirmation", "topic": "B2B contract", "asks_for": "confirm the B2B contract" }
  ],
  "transcript": [
    { "line": 0, "role": "candidate", "started_at": "…", "ended_at": "…", "text": "…" }
  ]
}
```

- `kind`: `question`, `statement_expects_confirmation`, `statement_informs`, `small_talk`, `logistics` or `closing`; `null` when the reading gave none (the turn stays, with its text and times). A turn that does several things takes the kind of what it asks at its end.
- `topic`: 2 to 6 words. `asks_for`: what the turn wants from the candidate, or `""`.
- `started_at` / `ended_at`: wall clock (ISO, milliseconds) when the first and the latest transcription fragment of the line reached the page (`use-voice-session.ts`). That is when the text arrived, not when its audio played; the interviewer's audio can trail its text.
- When the reading fails, or the call had no answers (no report, no reading), the download still works: `labels_error` says why and every note has `kind: null`.
- The reading the notes come from is stored with the report (`interview_reports`); the transcript is in `voice_transcripts`, as for every session.

## Coding round

A lesson for a live-coding interview adds `interview.coding` (stored with the interview block in `resources.interview`, no migration). Schema: `src/lib/coding/format.ts`. It drives two things in the learn view:

- **Escribilo en código**, under the reading section of each problem (`problem.concept`): its `exercises`, usually `guided` (the plan as comments, TODOs in the core) and then `blank` (the signature only). Editor (CodeMirror, no AI completion), **Probar** runs the example and hidden tests, **Correr** runs the file and shows its `console.log`. Drafts and solved exercises are kept in the browser.
- **Coding en vivo**, the last step (`?step=coding`): a timed mock with a voice interviewer (Gemini Live, the interview mock's session) who presents a problem, answers clarifications from `clarifications`, watches the code, keeps time and gives hints one rung at a time; at the end the final code runs against every test and a written scorecard appears (`POST /api/interview/coding-report`, DeepSeek, five dimensions scored 1 to 4 with quoted moments). Attempts (transcript, final code, facts, report) are kept in the browser.
- **The pad** (the mock's editor, like CoderPad): a language picker (TypeScript, JavaScript, Python 3), **Correr** runs the file and the console shows its `console.log` or `print`, **Probar ejemplos** runs the example tests, and autocomplete starts off (a checkbox turns it on), as in a real interview. Language and autocomplete are remembered in the browser. The interviewer's `[EDITOR]` and `[RUN]` notes say the language, what the run printed and which tests passed, and a language switch is shown to them as such. The lesson writes each problem once, in TypeScript: the JavaScript starter is the TypeScript one with its types stripped, and the Python starter a stub generated from its signature (`src/lib/coding/starters.ts`); `problem.starters` (`{ javascript?, python? }`, optional) overrides either. A starter that is more than a signature (a debugging exercise) has no generated Python stub, so that problem is TypeScript and JavaScript only unless `starters.python` is written. The tests stay TypeScript in every language.

```json
"coding": {
  "context": "The round being rehearsed (English).",
  "interviewer": { "name": "Sam", "role": "…", "tone": "…", "voice": "Schedar" },
  "minutes": 30,
  "phases": [{ "id": "clarify", "title": "Aclarar", "from": 0, "to": 0.1, "what": "…", "drill": "tt-f2-aclarar" }],
  "stuck_drills": ["tt-f6-trabado"],
  "problems": [{
    "id": "two-sum", "title": "Two Sum", "difficulty": "easy", "pattern": "Hash map", "concept": "3yt-two-sum", "minutes": 15,
    "statement": "…", "examples": [{ "input": "…", "output": "…" }], "constraints": ["…"],
    "clarifications": [{ "topic": "sorted?", "answer": "No." }],
    "exports": ["twoSum"], "starter": "export function twoSum(…) {…}",
    "example_tests": "import { twoSum } from './solution';\ntest('example 1', () => { expect(twoSum([2, 7], 9)).toEqual([0, 1]); });",
    "tests": "…hidden edge cases…",
    "hints": ["a question", "a direction", "the step"], "follow_ups": ["…"], "senior_signals": ["…"], "pitfalls": ["…"],
    "solution": { "approach": "…", "time": "O(n)", "space": "O(n)", "code": "…" },
    "exercises": [{ "id": "two-sum-guided", "level": "guided", "title": "…", "instructions": "…", "starter": "…" }]
  }]
}
```

- **The interviewer's voice.** `interviewer.voice` (optional): one of `LIVE_VOICES` in `src/lib/voice/live-models.ts` (Kore, Charon, Schedar, Iapetus); the coding interviewer speaks with Charon when it is not set. An interview persona (`interview.personas[]`) takes the same `voice`; without it, the tutor's (Kore).
- **No vistos.** `problem.unseen: true` (optional): a problem the lesson never shows (no `concept`, no exercises), for the mock only, where the problem of a real round is new. The mock lists these first, starts on the first one not tried yet, and hides its title and pattern on the card until it has been tried.
- **Núcleo / red de seguridad.** `problem.tier` (optional): `core` (write it from a blank page) or `safety_net` (read it and say its complexity). The mock lists core problems first, labels each card and preselects the first core medium; without tiers it preselects the first medium.
- **Complejidad.** `problem.complexity` (optional): `{ time, space, brute?, say, drill? }`, where `time` and `space` are `{ answer, options, why }` (the answer among 2 to 6 options, `why` one line in the learner's language), `brute` is `{ time: { answer, options, why }, space, why }` when the brute force costs something else, `say` is the answer as said on the call (English, " / " marks) and `drill` the lesson drill with that sentence and its recording. Once an exercise passes every test, a **Complejidad** step appears under it: pick time and space (and the brute force's time), or say it aloud (the browser's recognizer, `en-US`; `src/lib/coding/big-o.ts` maps what it heard to the options), then **Ver respuesta** marks each part with its reason and shows the sentence with **Escuchar** and **Repetirla con el micrófono** (opens its drill in Repetir). Answers are kept in the browser. The mock interviewer always asks for the time and space of the final code and probes a vague answer; the scorecard scores `complexity` as its own dimension against it.
- `coding.complexity_drill` (optional): `{ concept, title, instructions, items }`, each item a complexity check plus `id`, `title` and `code` (a short TypeScript fragment). It shows under that concept's reading in place of code exercises: read the fragment, say its Big-O, see the correction.
- Tests are TypeScript against the candidate's file (`import … from './solution'`), with `test` and a small Jest-like `expect` (`src/lib/coding/harness.ts`: toBe, toEqual, toThrow, toContain, toBeLessThan, `.not`, `.rejects`…). They run in a Web Worker (Sucrase strips the types; a run is killed after 6 s), never on a server. `example_tests` and `tests` run as two files, each in its own scope, so both may declare the same helper (`const sorted = …`).
- Python runs on Pyodide (0.29, from jsDelivr) in one worker that stays loaded (`src/lib/coding/run-python.ts`; a run is killed after 10 s and a fresh interpreter loads). The same TypeScript tests call the candidate's Python: `src/lib/coding/python-run.ts` looks the imported name up as written, in snake_case or as a method of `class Solution`, turns arguments into Python lists and dicts and results back into arrays and objects, and wraps a class the tests construct.
- `phases[].drill` and `stuck_drills` name drills whose text (cut at " / ") is the phrase list the mock's guide shows.
- The hint ladder never goes into the interviewer's prompt, and it is closed by default: the page hands it one rung at a time, when the candidate asks for help, or says yes after the interviewer offered one because the code had not moved since a check-in (`src/lib/coding/mock-runtime.ts`).
- Every note the page sends the interviewer (`[EDITOR]`, `[RUN]`, `[HINT]`, `[TIME]`, `[CHECK-IN]`) waits for a quiet moment (`quietToSend`): text that reaches the Live session while the candidate is mid-sentence can make it drop what they are saying. "Talking" is read on the microphone (`src/lib/voice/mic-activity.ts`), which also puts "No te escucho" on screen when the microphone delivers nothing, or when the candidate spoke, went quiet and nothing was transcribed (the rule and its measurements: `docs/research/voice-probe/coding-mock-deaf.md`). A small line under the header says what the microphone and the connection are doing (`micStatusLine`).
- **Turnos adaptativos (beta)**, a checkbox on the mock's setup screen, off by default: the page marks the turns instead of the server (`src/lib/voice/turn-detector.ts`), ending one 0.9 s after the last word when the candidate is not typing and 3.5 s after it while they type. Measured with `npx tsx scripts/probe-coding-mock-turns.ts <lesson.json>` (paid: one session per arm and rep).
- `npx tsx scripts/verify-coding.ts <lesson.json>` proves every reference solution passes its tests and every starter fails one; `seed-lesson.ts` runs the same check (also with `--dry-run`) and writes nothing if it fails.
- `npx tsx scripts/probe-coding-mock.ts <lesson.json>` checks the interviewer against the real Live API (paid: one session).

## What the loader does

1. Validates the whole file before writing anything, and says which drills with audio have phrase timings (and why the others do not).
2. Upserts `concepts`, `resources` (core curriculum: `created_by` null, `type: article`, no URL), `resource_concepts`, `resource_sections`, `inline_quizzes`, `question_bank`, `concept_cards`, `lesson_drills`, and uploads the audio.
3. Unless enrollment is off (`enroll_cards: false` or `--no-enroll`), sets the owner's `concept_progress` to level 1 (never lowers a higher level) and enrolls the cards in `review_schedule`, like `/api/review/enroll`. A card is never enrolled twice by content: if the owner already has a card with the same front and back (any lesson, compared case- and spacing-insensitively, `cardContentKey`), or the lesson repeats one of its own cards, it is skipped and counted as a duplicate (2026-11-18: a v2 that re-namespaced v1's concepts added 63 copies to the deck).

Re-running is safe: every row id is derived from the lesson (`stableUuid`), so rows update in place and review progress survives. Quizzes, questions and cards the lesson no longer has are deactivated; sections and drills it no longer has are deleted.

## Where it shows

- Library (`/library`, which `/dashboard` redirects to): the resource card gets a **Practicar** button.
- Learn view (`/learn/<id>`): the APPLY step embeds the practice page.
- Everything is in the learn view, `/learn/<id>`: each section ends with its drills ("Decilo en inglés", every mode inline), APPLY becomes **Practicar** (every drill by group, with the groups and what is practiced in the side navigation) and the last step is **Entrevista**. Deep links: `?step=practice&drill=<id>&mode=listen|copy|repeat|sentences|recall` (old links: `shadow` opens `sentences`, `dictation` opens `listen`), `?step=interview`. `/resource/<id>/practice` redirects there. Best scores per drill are kept in the browser (localStorage). Each drill in "Decilo en inglés" shows its grade from 1 to 5, the best of the evaluations its attempts already got (Repetir, Frase por frase and Copiar % mapped around the 85 % pass bar: 95+ is 5, 85+ 4, 70+ 3, 50+ 2; Pregunta → respuesta: La tenía 5, A medias 3, No salió 1), or **Pendiente** if it was never practiced (`src/lib/practice/drill-grade.ts`); the section header counts the pending ones.

### Pregunta → respuesta: the answer is judged

In the `recall` mode the spoken answer is heard and judged against the drill's own `text_en`, by a third party that reads for meaning and is lenient on purpose.

- **Hearing.** The browser's speech recognition (Web Speech API, `en-US`), the same one Repetir and Frase por frase use (`src/components/practice/recognition.ts`). It listens from the start of the countdown until "Ya está" or the end of the timer. No audio leaves the page for this: only the text is sent. Hook: `src/components/practice/use-recall-answer.ts`.
- **Judging.** One request per answer to `POST /api/practice/recall-eval` with `{ resourceId, drill, transcript, cutOff }`. The route reads the question, the reference and, when the lesson's `interview.questions` links the drill, its `key_points`, and makes one call to the evaluation model every other evaluation uses (`callDeepSeek`, model name `deepseek-chat`, JSON output, `TOKEN_BUDGETS.RECALL_EVAL` = 400 output tokens, 15 s timeout). Prompt, rules and parsing: `src/lib/practice/recall-eval.ts`.
- **What it returns.** Two to four main ideas of the reference, each marked said or not (in Spanish), whether the question was answered, one short suggestion and a grade: La tenía / A medias / No salió. Other words, another order or a shorter answer are not penalized; when the question asks for one thing and the reference has several, one told with its concrete detail is complete. `settleRating` keeps the grade consistent with the listed ideas, always toward the learner.
- **On screen.** The evaluation shows above "La respuesta" with the grade preselected. 1 · 2 · 3 change it, Enter confirms; while the judge is still out, Enter waits unless a grade was chosen by hand. The stored result is the same `RecallRecord` as before (`recordRecall`, localStorage), so reviews and "Mejor:" are unchanged.
- **Fallback.** No recognizer (Firefox), a blocked microphone, fewer than three words heard, no network, a model error or the monthly token limit: the mode says so in one line and is self-rated, as it was. An answer with nothing to judge makes no model call.
- **Cost.** About 1,000 tokens per answer (measured on drill `34-regla-por-un-error`: 844 to 911 in, 157 to 167 out). Logged under the `recall_eval` category of token usage.
- **Tests.** `src/lib/practice/__tests__/recall-eval.test.ts` (hand-made transcripts, the model and `fetch` mocked; nothing touches the network).
