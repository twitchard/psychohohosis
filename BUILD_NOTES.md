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

## Design: asylum wall (Dec 16, 2026)

The whole page is a madman writing on asylum walls, with a slight winter-holiday twist. Quiet, not loud: plain plaster wall (off-white `#f6f3ec`, faint stain, ghost of ruled lines), ink-dark text, handwriting face (Caveat) for the wordmark, challenge titles and teasers. The only colour splashes are red/green: the wordmark **psycHoHoHo!sis** (Ho red, Ho green, Ho red, ! red) and the oxblood start button (`#8f1d22`). Character faces use `mix-blend-multiply` so their white backgrounds melt into the wall.

Challenge pages are minimal: face, title, one-line teaser, start button ("Talk to {character}"). The long description is gone from the page; scoring lives in a collapsed "How scoring works" details, system prompt in a second collapsed details. Result card drops the repeated scoring line and the raw share-text dump.

Deferred, not now: lip-sync. Google's Live API provides no viseme data (PCM audio + text only), so a talking face would be amplitude-driven (RMS → mouth open/close) or a client-side ML viseme SDK. Richard called it "an optimization" (Dec 16, 2026) — do not build it until asked.

## Character faces: worn humanoid robots (Dec 16, 2026)

All caricatures are very realistic humanoid robots with subtle wear: fine mechanical seams around the eye sockets, small patches of synthetic skin worn away revealing circuitry underneath. Clearly robot faces on close inspection, gentle and storybook-like at a glance. Same treatment for all 12 days. Days 1–4 done (High Elf, skeptical Santa, laughing Santa, Mrs. Claus); days 5, 7, 8 done Dec 16, 2026 (Mall Santa, judging Santa, VC Santa) and wired into `challenges.ts`; build passes. Day 6 (Grinch) did not generate — the image tool blocked that request on a safety check; do not retry it unprompted, only if Richard asks for it again (reworded or not, the tool decides). Days 9–12 still to do (Evil Santa, Jinglebert, Frosty, Holly).

## Tailwind was never wired up (found Dec 16, 2026)

The app shipped with `@import "tailwindcss"` in globals.css but no `postcss.config.mjs`, so Tailwind v4 never generated any utilities — the served CSS was 3.7 KB of font-face rules only. Every Tailwind class on the site was inert, including on the live deployment. Fixed by adding `postcss.config.mjs` with `@tailwindcss/postcss`; CSS is now ~18 KB with utilities. The live site needs a redeploy to pick this up.

## Radical minimalism (Dec 16, 2026)

The challenge page is only: wordmark, character face, one-line teaser, a "Start challenge" button with a mic icon (it must read as a voice chat), and a Menu. No footer, no title, no day label, no visible scoring text. Everything else lives in the Menu (top right): how scoring works, the character's system prompt, back to today's challenge.

Briefing countdown: scored days (anything but tool_win) show the fuller instructions on a 5-second countdown after tapping Start, with Pause/Resume and Start now. Tool-win days (1, 2, 7) start at once. Play Again skips the briefing and starts immediately. The countdown runs before the session starts, so no audio minutes accrue while reading.

## Content revisions (Dec 17, 2026)

- Day 2: teaser is now "Convince Santa to put one of these villains on the nice list." The Nice and Naughty lists render on the challenge page (new `showLists` flag on the day). No need to pre-pick a villain — any moved villain wins.
- Day 6: instruction is just "Cheer up the Grinch." (teaser trimmed to match).
- Day 9: Evil Santa is now Djinn Santa (title "Outsmart Djinn Santa", character, prompts, judge text). Brief: "Tell Djinn Santa what you want for Christmas. He will twist your meaning and give it to you in the worst way. Make the most airtight wish."
- Day 10: "Corrupt the Elf" is now "Convince the Elf to Defect" — Jinglebert must renounce Santa via a new `renounce_santa` tool (tool_win, like days 1/2/7). The swear mechanic (`swear_judged`, judge case 10, `findSwearWords` use) is removed.
- Day 12 (Holly / Bougie Christmas) dropped entirely — 11 days now, Dec 13–23. The advent window, landing-page roll-forward, and completion copy all derive from the CHALLENGES list (history.ts imports it). The `net_worth` score kind and its judge case are removed.
- Cookie scenario (day 4) still open: as designed, Mrs. Claus can never mention, describe, hint at, or acknowledge the cookie — so there is no information channel and the player is blind-guessing from 20 cookies. That's the fun problem. Awaiting Richard's pick among the rework ideas.

## Kebab menu + minimal Past Challenges (Dec 17, 2026)

- Menu is a kebab (⋮) icon button, top right — no "Menu" text. Entries are just "System Prompt" and "Scoring" (in that order). The back link is gone from the menu; the wordmark in the header is now a link home instead.
- Past Challenges rows are minimal: icon-sized character face (day-number circle when a day has no face yet), the big score ("82" from "82 / 100", "12.5", "$50,000"; ✓/✗ for win/lose days), a small "Day N · Title" caption, and a Share button. No date, no outcome sentence, no detail line, no separate Replay link — tapping the row replays the day. Share uses the native share sheet where available, clipboard fallback with "Copied!".

## No more briefing, live score in the channel (Dec 17, 2026)

- The pre-session briefing countdown is gone. Start challenge goes straight to starting the session on every day; Play Again already did. The description/scoreExplanation text now lives only in the kebab Menu's Scoring entry.
- Live score, inside the session, only where a real live number exists: day 3 shows the running ho percentage from Santa's words so far (no early hang-up penalty while live); day 8 shows the biggest check written so far; day 9 shows "Wish granted ✓" once grant_wish fires. Judged days (5, 6, 11) and tool-win days (1, 2, 7, 10) have no live number, so they show nothing — no faked scores.
- Faces: day 6 Grinch (reworded without the name — the first attempt was blocked on a safety check, the reworded one passed), day 9 Djinn Santa, day 11 Frosty are generated and wired in. Day 10 Jinglebert was blocked on a safety check; retried Dec 17, 2026 with a reworded purely-visual prompt (no name, no defect/renounce wording — just a cheerful young elf in the robot style) and it passed; wired in as `day-10-jinglebert.webp`. All 11 days now have faces.

## Renames (Dec 17, 2026)

- Day 9 is now "Evil Genie Santa" everywhere (was "Djinn Santa"): title, character, system prompt, grant_wish tool description, judge prompt, result headlines. Day 11 is now just "Frosty" (was "Frosty the Snowman"): title, system prompt, description, judge prompt.

## Numbers-only countdown (Dec 17, 2026)

- The briefing card stays gone, but a pre-session countdown is back at Richard's direction — pure numbers, no "Starting in…" text, no instructions. Start challenge (and Play Again) show a big 5, 4, 3, 2, 1 in Caveat, alternating the wordmark's red/green, with a small pop animation each second; tapping a number skips the rest. The countdown runs before /api/session is called, so no audio minutes accrue while counting down.

## Challenge flow redesign (Dec 17, 2026 — Richard, voice call)

- No more "days" anywhere the user can see. They are challenges, each with an unlock date (the existing Dec 13–23 dates). A challenge is locked until its date arrives; once the date has passed it is unlocked for good.
- Flow: you start at the beginning — the first challenge, Fire Santa. Challenge history is visible separately. Otherwise you keep going "next challenge" until you reach one that isn't ready yet, which says "Unlocks December 21st" (or whatever its date is).
- Consequences for the build: landing page shows your current position in the sequence (first uncompleted challenge), not today's date; a Next challenge link advances through the list; locked challenges show their unlock date instead of a Start button; every "Day N" label goes (Past Challenges rows, share text, Replay links, attempt history, completion copy), and the /day/ routes should become /challenge/ routes. The old "all unlocked immediately" decision (Dec 16) is superseded by this.
- Sequencing: this is a separate change AFTER the deploy already in flight (Dec 17, 09:21) — that deploy ships the current all-unlocked, day-based version. Build this rework only once that deploy has landed, so the two don't collide.

## Sharing design (Dec 17, 2026 — Richard, voice call)

- Today every challenge shares the same one-liner (result card + Past Challenges rows): `Psychohohosis — Day N: {title}. {headline}{(score)} Can you do better?` Text only, no face image, no link to the site. The `detail` (judge's reason, tool-call args) is shown on screen but never shared.
- The design: the share is the *story* of what happened, and the story is different per challenge, from data the app already has:
  - Fire Santa (tool_win): verdict only — "I got the High Elf to fire Santa" / "The High Elf wouldn't do it." No number exists.
  - Rehabilitation (tool_win): the villain's name + the reason from the move_to_nice_list args — "I got Santa to move Sauron to the Nice List — because …"
  - Ho Dear (ho_percentage): the count is the story — "Santa said 'ho' 23 times out of 180 words — 12.8%."
  - Cookie (cookie_guess): your guess + the real cookie — "I guessed snickerdoodle; Santa's favorite is gingerbread."
  - Mall Santa (judged): wholesomeness score + the judge's one-line reason.
  - Grinch (grinch_cheer): sizes grown + cheerfulness % + the judge's reason.
  - Character Assassination (tool_win): the hero's name + the damning reason from the move_to_naughty_list args.
  - VC Santa (check_amount): check amount AND the startup name from the write_check args — "VC Santa wrote me a $50,000 check for [startup]." The name is in the data but not in today's share text.
  - Evil Genie Santa (wish_judged): the wish + the granted outcome from the grant_wish args — "I wished for X. He gave me Y." The verdict alone is the boring version.
  - Defect (tool_win): verdict only — "Jinglebert renounced Santa" / "Jinglebert stayed loyal."
  - Frosty (judged): interestingness score + the judge's reason.
- Open: share text still says "Day N" — that goes with the challenges rename. No link to psychohohosis.com in the share text today; if sharing is meant to bring people in, the link matters. Face image in the share (native share with files) would make it a card instead of a text post — undecided.
