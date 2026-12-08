# e2e: the local audit harness

A fully local copy of Jarre (its own Convex backend, its own test user, the
real lessons) and a Playwright walk that clicks every screen and button of the
main flows, measuring each step. It exists so the "audit → fix → verify" loop
can test the logged-in app without touching production.

## Run it

```sh
npm run e2e:up      # local Convex backend + test user + lessons (idempotent)
npm run e2e:local   # push convex/ if it changed, build the working tree, serve it on :3117, walk it (desktop, then phone)
npm run e2e:down    # stop the app server and the local backend (data kept; `-- --wipe` deletes it)
```

- `npm run e2e:local -- --reuse-server --keep-server` keeps a running app
  between rounds (no rebuild); `--viewports desktop` runs one viewport;
  `--round 3` writes screenshots to `round-3/`; anything after a second `--`
  goes to Playwright (`-- -g "feed"` runs one flow).
- `npm run e2e:server` (re)builds and serves the app alone; `-- --stop` stops it.
- `npm run e2e:up -- --wipe` (or `e2e:down -- --wipe`) throws the local
  deployment away; the next `e2e:up` creates it again and reseeds.

Output:

- `e2e/report/latest.json`: one record per step (`steps`) and the ranked
  problems (`problems`: broken steps, buttons that errored, console errors,
  failed requests, slowest interactions, heaviest pages, LCP, layout shift,
  long tasks, server calls the mocks answered). Also copied next to the
  screenshots as `report.json`.
- Screenshots: `~/Desktop/_revisar/jarre-loop/round-<N>/<project>--<flow>--<step>.png`
  (1440x900 and 390x844).
- `e2e/report/artifacts/`: Playwright traces of failed tests (`npx playwright show-trace …`).
- `~/.cache/jarre-e2e/backend.log`: the local backend (`convex dev`) output.

## What is isolated, and how

| Risk | Guard |
| --- | --- |
| Writing to a hosted Convex deployment (production, the owner's) | The backend is an anonymous local deployment of the Convex CLI (`CONVEX_AGENT_MODE=anonymous`, no Convex account) in `~/.cache/jarre-e2e/backend`, on ports 3230/3231. Every CLI call runs there with `CONVEX_DEPLOY_KEY`, `CONVEX_DEPLOYMENT`, `CONVEX_URL` and the self-hosted variables removed, and `assertLocalBackend` (`e2e/lib/convex.mjs`) refuses a backend dir whose deployment is not `anonymous:` or whose ports are not the harness's. `.env.e2e.local` is written by `e2e:up`; `e2e/lib/env.mjs` refuses any Convex URL that is not loopback. The app is built and served from a copy of the working tree in `~/.cache/jarre-e2e/app` that never receives a `.env*` file, and every secret the real `.env.local` sets is overridden in the process env. |
| Other local backends | 3210/3211 are the landing's and 3220/3221 the migration rehearsal's (`npm run convex:local`): the harness never uses them, and its backend dir is its own, so its data never mixes with theirs. |
| Server-side calls to DeepSeek, Gemini, DeepL, YouTube | `e2e/server/net-guard.mjs` is preloaded into the seed tool, `next build` and `next start`: loopback passes, DeepSeek / the Gemini Live token / DeepL get canned answers (`e2e/mocks/`), YouTube thumbnails a placeholder PNG, Google Fonts pass (build time), anything else throws. Every non-loopback call goes to `~/.cache/jarre-e2e/net-guard.log`. |
| Browser calls to Gemini Live, YouTube, CDNs, Google sign-in | Chrome runs with `--host-resolver-rules` that resolve only loopback. The Gemini Live socket is answered by `routeWebSocket` (setup completes, nothing is said). Web Speech is a fake recognizer. Blocked requests are listed per step as `blockedExternal`, not as failures. |
| The owner's dev server, other harnesses | The harness uses port 3117 and refuses 3005 (the owner's `next dev`). Not 3107: `scripts/perf/measure-learn.mjs` serves there, and a run on 2026-11-18 lost its server mid-walk while sharing it. It never builds in the repo's `.next`. |

## Auth mode

The harness runs the app as it ships: **open mode** (`JARRE_AUTH_MODE=open`,
`src/lib/auth-mode.ts`), with the test user as the owner and a random
`JARRE_OPEN_SIGNIN_SECRET` that only the local backend and the harness app
hold (`.env.e2e.local`). `auth.setup.ts` has the test of the mode itself: a
browser with no cookies opens `/profile`, is served at once as the test user,
gets the two httpOnly session cookies, and `/login` sends it home. The logout
spec is skipped: open mode has no sign-out.

`E2E_AUTH_MODE=google npm run e2e:local` runs the same walk with the Google
login on (no session without `mintSession`), the logout spec included.

## The test user and its sign-in (test only)

`e2e:up` creates the test user with the app's own `users:createUser`, the
mutation a first Google sign-in runs, called with the claims Google would send
(a random email, verified, display name "E2E Test"). Sign-up is opened on the
local deployment for that one call (`JARRE_ALLOW_SIGNUP=1`, removed right
after). The new profile's uuid is then the only `ALLOWED_USER_IDS` of the local
deployment and of the app. Uuid, email and the profile's Convex id live in
`.env.e2e.local` (git-ignored, mode 600) and are never printed.

There is no Google in the harness. `mintSession` (`e2e/lib/convex.mjs`) opens a
session with the auth component's `_internal_dangerous_signIn`, the mutation a
finished Google sign-in ends in (the same one `tests/convex/harness.ts` uses on
convex-test), through `convex run --component auth`. That needs the
deployment's admin key, which the CLI only has for the local deployment: the
app has no route that reaches it, and a hosted deployment would need
`CONVEX_DEPLOY_KEY`, which the harness strips. The two cookies it returns
(`__convexAuthJWT`, `__convexAuthRefreshToken`) go into the browser as the
app's `/auth/signin` writes them. Every test gets a session of its own (the
`storageState` fixture of `tests/harness.ts`): the refresh token rotates on each
load, and Convex Auth revokes a session whose spent token keeps coming back,
which one saved session shared by all tests did from the second test on.

## The local backend

`e2e/lib/convex.mjs`. The backend dir holds a copy of `convex/` and `src/`
(convex/ imports a few modules from src/), the CLI's own `.env.local`
(`CONVEX_DEPLOYMENT=anonymous:…`) and the data in `.convex/local/default`.
`ensureBackend` (run by `e2e:up` and by `e2e:local`) copies the code, sets the
deployment's env (a random service key kept in `.env.e2e.local`, the test user
as the only allowed id, `SITE_URL` the harness app, placeholder Google
credentials that `convex/convex.config.ts` requires and nothing uses), starts
`convex dev` detached (it owns the backend process) and waits for the push. A
backend already running with the same code and env is reused; a change in
`convex/` or `src/` restarts it with the new code. The first `e2e:up` on a
machine downloads the backend binary (the CLI keeps it in `~/.cache/convex`).

Lessons: `scripts/seed-lesson.ts` (the repo's own tool) with `--user <test
user>`, run with a cwd whose only `.env.local` points at the local backend.
Defaults: `3y-health-tecnica-v2`, `3y-health-tecnica-repaso` and the older
`3y-health`, read from `~/Desktop/demaria/50-aprender/entrevistas/` (a missing
file is skipped with a warning). Drill audio the lessons have on disk is stored
in the local deployment. `npm run e2e:up -- --lessons a.json,b.json` seeds
others; `--no-seed` skips seeding.

The e2e walk does not run in CI: it needs those lesson files and Google
Chrome (the drills' AAC audio). CI runs lint, both typechecks, the unit tests,
the Convex tests on convex-test and the build (`.github/workflows/ci.yml`).

## Mocks

- DeepSeek: `e2e/mocks/deepseek.mjs`, one rule per prompt (matched on the
  system prompt). An unmatched call answers `{}` and is listed in
  `problems.serverCalls` with rule `default`: add a rule when a flow needs a
  real-looking answer.
- Gemini Live: the token route mints nothing (the guard answers the token
  request); the browser socket is mocked in `e2e/tests/harness.ts`.
- Speech recognition: `installFakeRecognizer` in `e2e/tests/harness.ts`
  "hears" `window.__e2eHeard` (or a default line) word by word.

## State between runs

`e2e:local` wipes the test user's learner state (step progress, answered
quizzes and before-reading questions, evaluations, voice sessions, XP; list
in `e2e/scripts/run.mjs`) before each viewport, so both start from the same
place. It empties those tables with one `convex import --replace`, after
checking that the deployment holds no profile but the test user. Enrolled cards and concept progress come from the seed: re-run
`npm run e2e:up` to restore them. `--keep-state` skips the wipe.

The walk tests the working tree as it is, other people's uncommitted work
included (`report.meta.dirtyFiles` lists it). When a control changes shape the
walk prefers stable contracts (deep links like `?step=practice&mode=recall`,
accessible names, `data-testid`) and records a `note` instead of failing when
an optional control is simply gone.

## Adding to the walk

`e2e/tests/walk.spec.ts`. Wrap each action in `walk.step(name, fn)`; click
through `walk.tap(locator, label)` so the click is timed; use
`walk.sweep(region)` to click every button of a region once. A failing step
does not stop the flow; the test fails at the end listing the broken steps.
Never sweep data-destroying controls: `SWEEP_DENY` in `harness.ts` lists what
a sweep never clicks.
