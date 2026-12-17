# Build Notes — Psychohohosis (fresh rebuild)

Built 2026-12-17. Stack: Next.js 16 (App Router), TypeScript, Tailwind v4,
`@google/genai` **3.11.1** (installed; `^3.11.1` in package.json).

## What was verified

- `npm install` — clean (91 packages).
- `npm run build` — **passes** (TypeScript + production build, all routes).
- `npm run dev` — homepage (`/`) renders all 12 days with dates, titles,
  teasers, durations, characters (HTTP 200); `/day/4` and `/day/12` render
  (200); `/day/99` correctly 404s.
- API routes exercised without a key:
  - `POST /api/session` → 503 with a clear "GEMINI_API_KEY is not
    configured" message (`keyMissing: true`), which the UI surfaces with a
    pointer to the README.
  - `POST /api/judge` → 503 without a key; 400 for a day that doesn't use
    judging.
  - `POST /api/tools/fire_santa` → 200 with the canonical fired result.
  - `POST /api/tools/bogus_tool` → 400 unknown tool.
  - `POST /api/tools/write_check` with amount 0 → 400 validation error.
  - `POST /api/guess` with no server state → 409 "not available on this
    server instance" (expected; see limitations).
- SDK surface verified against the installed `@google/genai` 3.11.1 type
  definitions (`node_modules/@google/genai/dist/genai.d.ts`) and Google's
  official Live Interactions docs (fetched 2026-12-17):
  - `new GoogleGenAI({ apiKey, apiVersion: "v1beta" })`
  - `ai.interactions.create({ model, store, system_instruction, tools,
    generation_config, api_version })` — `store: false` required.
  - `ai.interactions.authTokens.create(interactionId, { api_version })` →
    `{ auth_token, expires_at }`.
  - `ai.interactions.connect(id, { transport: InteractionWebRTCTransport,
    api_version })`; `session.receive()` async iterator;
    `session.send({ event_type: "function_result", call_id, name, is_error,
    result })`; `session.complete()`; `session.detach()`;
    `transport.setAudioEnabled(bool)`.
  - Server events: `output.transcript.{start,delta,stop}` (ignore `interim`),
    `function_call` (`call_id`, `name`, `arguments`), `interaction.status_update`,
    `interaction.requires_reconnection`, `interaction.completed`, `error`.
  - Duplex: no mid-session text turns, no `output.interrupted`, 60s idle
    timeout, `thinking_level` `low`/`medium`/`high` (`minimal` rejected).
- Judge model: the task brief suggested `gemini-3.5-flash-lite` "or another
  cheap current text model — verify the name exists". Verified:
  `gemini-3.5-flash-lite` exists (GA July 2026, listed on Google's Gemini
  API pricing page at $0.30/1M in, $2.50/1M out). It is the default
  (`GEMINI_JUDGE_MODEL` overrides it).

## What was NOT verified live (no API key available)

- **No live voice session was run.** No `GEMINI_API_KEY` exists in this
  environment and none was invented or fetched. Everything downstream of
  `POST /api/session` succeeding — the WebRTC handshake, audio flowing,
  transcripts arriving, a real `function_call` round-trip, reconnection,
  `session.complete()` draining to `interaction.completed` — is implemented
  exactly per the official docs and the SDK's typed surface, but has not
  been exercised against Google's servers. The first real session is the
  moment of truth; see "First voice session" below.
- The judge route's `generateContent` call (model name, JSON response
  parsing) has not been run against the API.
- Voice names per character (Aoede, Fenrir, Charon, Sulafat, Algenib,
  Enceladus, Puck, Rasalgethi, Umbriel, Zephyr, Erinome, Kore) are the
  documented Gemini Live preset voices; whether every one is accepted for
  `gemini-live-duplex-1` specifically is unconfirmed — if the API rejects
  one, swap it in `src/lib/challenges.ts` (any voice works; the mapping is
  cosmetic).
- No microphone/browser test was possible in this environment (headless VM).

## Deviations from BUILD_SPEC.md

1. **Day ordering / content source.** `challenges.md` (the original repo's
   file) lists the challenges in a different order and with different
   mechanics than the spec's 12-day table — e.g. its day 3 "Ho ho ho" scores
   by halving for user utterances, its day 5 is "Schwasted Santa", it has a
   "Reindeer Upsell" day, and its Naughty List has Emperor Palpatine instead
   of Skynet. The spec's table is authoritative and was followed; the
   spec's own notes (site lists win over `challenges.md` for Skynet) were
   applied. The extra `challenges.md` days (Reindeer Upsell, Schwasted
   Santa) are not in the 12-day table and were not built.
2. **Day 12 net-worth instruction.** The spec says to instruct the model
   "via a final text instruction in the live session if supported, else via
   the judge". Duplex does **not** support mid-session text turns, so the
   instruction lives in Holly's system prompt (state the estimate clearly
   as a dollar figure near the end) and the judge extracts it from the
   transcript. Same outcome, no live-session text needed.
3. **Day 9 `grant_wish`.** Implemented per the spec's "simplest" option:
   the model calls the tool with `wish` + `granted_outcome`; the server
   returns the outcome as the tool result; the judge scores whether the
   outcome is actually good for the user.
4. **Day 10 swear detection.** Profanity first-pass runs on the model's
   transcript turns only (user's words don't count); the Gemini judge
   confirms before a win is awarded. If no profanity matches, the judge is
   not called at all.
5. **Day 3 early hang-up penalty.** Implemented as specified: +10 points,
   stated on the results screen.
6. **Server-side state is in-memory** (`src/lib/session-store.ts`). The
   spec's architecture (server owns Gemini access; tool results recorded
   server-side) is followed, but without a database the Day 4 secret cookie
   and tool records live in a module-level `Map`. On a long-lived server
   this is fine; on serverless (Vercel) a guess or tool record can land on
   a different instance than the session. The app degrades gracefully (409
   with an explanation for Day 4; the browser keeps its own copy of tool
   results). A durable store (e.g. Vercel KV / Upstash) would fix this
   properly and is the obvious first hardening step.
7. **Greet-first instruction.** Appended server-side to every system
   prompt at session creation (Duplex has no user greeting turn). The day
   page shows the base prompt and notes the appended instruction.
8. **Judge model default** is `gemini-3.5-flash-lite` (verified to exist),
   not `gemini-2.5-flash-lite` — both exist; 3.5-flash-lite is the newer GA
   cheap model. Overridable via `GEMINI_JUDGE_MODEL`.

## No deviations on the hard rules

- No code copied from twitchard/voice-ai-daily-challenge (or any repo).
  Only scenario text / system prompts from `challenges.md` and
  `challenge-prompts.json` were reused verbatim, as the spec allows.
- No secrets anywhere. `.env.example` contains the key name only.
- No GitHub repo or Vercel project created.
- WebRTC + ephemeral tokens used; no server relay was built.

## Landing-page redesign (2026-12-17)

Per Richard's design decision: the landing page is the challenge itself —
no day list. `src/app/page.tsx` shows today's challenge by its Dec 13–24
advent date (day 1 = Dec 13 … day 12 = Dec 24), rolling forward to the
next uncompleted day when today's is done, wrapping to day 1 if needed;
when all 12 are complete it shows a completion state with replay links.
"Today" is the visitor's local date, recomputed client-side on mount (the
server's clock can already be a day ahead in UTC). The challenge UI is
shared via `src/components/ChallengeView.tsx`, used by both `/` and
`/day/[n]` (whose back link now reads "← Today's challenge"). Finishing a
challenge on the landing page offers an explicit "Up next" card — the
current challenge never swaps out from under a finished session.

Past Challenges (`src/components/PastChallenges.tsx`) renders nothing
until at least one attempt exists; then it lists the most recent attempt
per completed day with outcome, date, result detail/score, and a replay
link. Attempts are stored in localStorage with the full result
(`src/lib/history.ts`: `title`, `detail`, `scoreLabel`, `scoreText` added
to `AttemptSummary`; older records without them still load and fall back
to the challenge title). `saveAttempt` fires
`twelve-days-of-ai:attempts-changed` on `window` so the section appears
without a reload. No voice/session logic, prompts, judging, tools, or
`/api/session` were touched.

Verified: `npm run build` passes; dev server `/` returns 200 with the
challenge shown and no day list; `/day/[n]` still 200 (404 for bad n).
History logic unit-tested in node (`todayAdventDay` clamping,
`pickCurrentDay` roll-forward/wrap/all-complete, `latestAttemptPerDay`,
`saveAttempt` round-trip + event, legacy-record compat); Past Challenges
render-tested both ways (empty → renders nothing; seeded new- and
legacy-format records → listed with results). No headless browser was
available in this environment, so the client-side mount behavior (history
load → section appears) was verified at the component/unit level, not in
a live browser.

## Session timeout hardening (2026-12-17)

Before any live use, the session lifecycle was hardened so a runaway session
can't bill audio minutes indefinitely. Layers, innermost first:

- Countdown timer (`DaySession`): ends the session at the challenge duration
  (120–300s) via `endSession(false)` → `live.complete()`.
- Google-side: Duplex idle sessions terminate after 60s of inactivity.
- Unmount cleanup (`DaySession`): navigating away mid-session fire-and-forget
  cancels the LiveSession — previously the object was orphaned, mic tracks
  kept running, and the interaction kept billing until Google killed it.
- Page-hide handling (`DaySession`): `visibilitychange` to hidden ends the
  session gracefully (scored attempt); `pagehide` fire-and-forget cancels it.
- Wall-clock watchdog (`LiveSession`, `maxAgeMs` = duration + 60s grace,
  passed by `DaySession` at construction): force-cancels the session and
  reports via `onError` so the UI ends the attempt — only ever fires if the
  React countdown somehow didn't.
- Reconnect cap (`LiveSession`): `runWithReconnect` gives up after 5
  `interaction.requires_reconnection` attempts, surfaces an error, and
  cancels (mic included) instead of looping forever.

Worst case per session now: duration + 60s of audio minutes (3–6 min total),
plus one judge call after the session ends. The ephemeral auth token expires
~30 min after minting, so even a fully wedged client can't bill past that.

Verified: `npm run build` passes. No live session was run (no API key
exercised); the backstops are static/client-side only.

## First voice session — steps for Richard

1. `cd` into the app dir, `npm install`, `npm run build` (should already
   pass).
2. Create a Gemini API key at https://aistudio.google.com/apikey.
3. **Enable billing** on the Google Cloud project behind that key.
   Duplex needs a paid-tier key; without billing, session creation fails.
   (Free tier exists but is ~5 requests/day and 1 concurrent Duplex
   session.)
4. Create `.env.local` in the app dir:
   `GEMINI_API_KEY=your-key-here`
5. `npm run dev`, open http://localhost:3000, allow microphone access,
   open any day, hit "Start Voice Session". The character greets first.
6. If the session fails, check the browser console and the terminal running
   `next dev` — the server logs the Gemini error. Common causes: billing
   not enabled (403), mic permission denied, or a voice name the Duplex
   model rejects (swap it in `src/lib/challenges.ts`).
7. Deploy to Vercel when ready: set `GEMINI_API_KEY` in the project env
   vars; no other config needed.

## File map

- `src/lib/challenges.ts` — all 12 days, prompts, tools, voices, lists,
  secret-cookie list.
- `src/lib/live-client.ts` — browser WebRTC session runner.
- `src/lib/scoring.ts` — Day 3 ho scoring, Day 10 profanity first-pass.
- `src/lib/history.ts` — localStorage attempt history.
- `src/lib/session-store.ts` — server in-memory interaction state.
- `src/lib/gemini-server.ts` — server Gemini client + model constants.
- `src/app/api/session/route.ts` — create interaction + mint auth token.
- `src/app/api/tools/[name]/route.ts` — authoritative tool execution.
- `src/app/api/guess/route.ts` — Day 4 cookie guess check.
- `src/app/api/judge/route.ts` — post-session Gemini judging.
- `src/app/page.tsx`, `src/app/day/[n]/page.tsx`,
  `src/components/DaySession.tsx` — homepage, day page, session UI.
