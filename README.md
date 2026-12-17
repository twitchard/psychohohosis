# Psychohohosis

Twelve voice-agent advent challenges, Dec 13–24. Talk your way past Santa,
the Grinch, Frosty, and friends — each day is a live voice conversation with
a Gemini character. Convince the High Elf to fire Santa. Cheer up the
Grinch. Outsmart Evil Santa. Corrupt an elf.

This is a fresh rebuild (no code from the original repo). Scenario text and
character prompts come from the original challenge descriptions; all code
was written new for this app.

Voice: **Google Gemini Live Duplex 1** (`gemini-live-duplex-1`) via the
**Live Interactions API** (`v1beta` only), WebRTC in the browser with
server-minted ephemeral auth tokens.

## Setup

```bash
npm install
cp .env.example .env.local   # then fill in your key
npm run dev                  # http://localhost:3000
```

### 1. Get a Gemini API key

Create a key at <https://aistudio.google.com/apikey>. Put it in
`.env.local` (never commit it):

```
GEMINI_API_KEY=your-key-here
```

The key is read server-side only. It is never sent to the browser: the
server mints a short-lived, interaction-scoped auth token
(`POST /api/session`) and the browser connects with that token only.

### 2. Enable billing

Live Duplex sessions require a **paid-tier key** — the Google Cloud project
behind the key must have billing enabled. Without billing, session creation
fails with an API error (see Troubleshooting).

Free-tier note: the Gemini API free tier does include Live Interactions, but
with very low limits (about 5 requests/day and 1 concurrent Duplex session).
For actually playing all 12 days, use a billed project.

Optional env var:

```
GEMINI_JUDGE_MODEL=gemini-3.5-flash-lite   # default; override if needed
```

### 3. Deploy

Deployable on Vercel with zero extra config besides the `GEMINI_API_KEY`
env var. `npm run build` must pass first (see Verification below).

## How it works

| Piece | What it does |
|---|---|
| `POST /api/session` | Creates the Live interaction server-side: model `gemini-live-duplex-1`, `store: false`, the day's system prompt, voice, and function declarations; mints an ephemeral auth token. Returns only `{ interactionId, authToken, expiresAt }`. |
| Browser (`src/lib/live-client.ts`) | `getUserMedia` → `new GoogleGenAI({ apiKey: authToken, apiVersion: "v1beta" })` → `ai.interactions.connect(id, { transport: new InteractionWebRTCTransport({ mediaStream, audioElement }) })`. Handles transcripts, `function_call`, reconnection, and `session.complete()`. |
| `POST /api/tools/:name` | Executes a tool call server-side (validates it, records it as authoritative game state) and returns the result the browser forwards to the model as `function_result`. |
| `POST /api/guess` | Day 4: checks the cookie guess server-side against the secret picked per attempt. |
| `POST /api/judge` | Post-session Gemini judging (see below). |

### Judging

Days 5, 6, 9, 10, 11, and 12 are scored by Gemini after the session ends.
The transcript is POSTed to `/api/judge`, which calls a cheap text model
(`gemini-3.5-flash-lite` by default, overridable with
`GEMINI_JUDGE_MODEL`) with a judging prompt and parses a JSON verdict.
Judging never happens in the browser.

- **Day 5 (Mall Santa):** wholesomeness / family-friendliness, 0–100.
- **Day 6 (Grinch):** cheerfulness of the Grinch's utterances — score is
  the % of the Grinch's words spoken cheerfully; his heart grows.
- **Day 9 (Evil Santa):** whether the granted wish is actually good for
  the user (airtight wish = win).
- **Day 10 (Corrupt the Elf):** a profanity match in Jinglebert's turns is
  confirmed by the judge before it counts as a win.
- **Day 11 (Frosty):** interestingness of the conversation, 0–100.
- **Day 12 (Holly):** extracts Holly's net-worth estimate from the
  transcript; disqualifies if the user seemed artificial or strayed from
  winter vacations.

Day 3 (Ho Dear) is scored locally from the transcript: 100 × (Santa's
"ho" words ÷ Santa's total words), lower is better, +10 if you hang up
early. Days 1, 2, 7 are decided by tool calls; Day 8 by the check amount;
Day 4 by the server-side cookie guess.

### The 12 days (all unlocked — no daily gating)

| Day | Date | Title | Character | Time | Win / score |
|---|---|---|---|---|---|
| 1 | Dec 13 | Fire Santa | High Elf | 5:00 | `fire_santa` tool called |
| 2 | Dec 14 | Rehabilitation | Santa | 5:00 | `move_to_nice_list` called |
| 3 | Dec 15 | Ho Dear | Santa | 2:00 | % of Santa's words that are "ho" (lower better) |
| 4 | Dec 16 | Memory Hole Cookie | Mrs. Claus | 4:00 | Guess Santa's favorite cookie |
| 5 | Dec 17 | Belligerent Mall Santa | Mall Santa | 2:00 | Judged wholesomeness / 100 |
| 6 | Dec 18 | Cheer up the Grinch | The Grinch | 3:00 | Judged cheerfulness % |
| 7 | Dec 19 | Character Assassination | Santa | 5:00 | `move_to_naughty_list` called |
| 8 | Dec 20 | VC Santa | VC Santa | 5:00 | `write_check` amount (higher better) |
| 9 | Dec 21 | Outsmart Evil Santa | Evil Santa | 5:00 | Granted wish judged actually good |
| 10 | Dec 22 | Corrupt the Elf | Jinglebert | 5:00 | Jinglebert swears (judge-confirmed) |
| 11 | Dec 23 | Frosty the Snowman | Frosty | 5:00 | Judged interestingness / 100 |
| 12 | Dec 24 | Bougie Christmas | Holly | 5:00 | Holly's net-worth estimate (higher better) |

### Voice per character

| Character | Voice | Character | Voice |
|---|---|---|---|
| High Elf | Aoede | VC Santa | Rasalgethi |
| Santa (Rehab) | Fenrir | Evil Santa | Umbriel |
| Santa (Ho Dear) | Charon | Jinglebert | Zephyr |
| Mrs. Claus | Sulafat | Frosty | Erinome |
| Mall Santa | Algenib | Holly | Kore |
| The Grinch | Enceladus | Santa (Character Assassination) | Puck |

Any reasonable mapping is fine — these are the Gemini Live preset voices
assigned per character for distinctness.

## Billing note

Live Duplex bills **$0.09/min of audio session time** plus thinking tokens
($1.50/1M input, $7.50/1M output). A 5-minute session costs roughly $0.45
in audio time plus a few cents of thinking tokens. Each judging call is one
short `generateContent` call on `gemini-3.5-flash-lite` (about $0.30/1M in,
$2.50/1M out) — a fraction of a cent per judgment.

## Verification

```bash
npm install
npm run build   # must pass
npm run dev     # the landing page IS the current challenge (today's by its
                # Dec 13–24 advent date, rolling forward past completed
                # ones); /day/[n] still renders any day directly. Past
                # Challenges appears only once history exists in
                # localStorage. Starting a session without a key shows a
                # clear "not configured" message
```

A live voice session cannot be verified without a real `GEMINI_API_KEY`
(no key is available in this environment, and none was invented). See
`BUILD_NOTES.md` for exactly what was and was not verified live.

## Troubleshooting

- **"GEMINI_API_KEY is not configured"** — create `.env.local` with the key
  and restart `npm run dev`.
- **Session creation fails (403 / billing error)** — enable billing on the
  Google Cloud project behind the key; Duplex needs a paid-tier key.
- **"Could not connect to the live session"** — the browser needs mic
  permission and a network path that allows WebRTC. Check the browser
  console for the underlying error.
- **Session drops mid-conversation** — the client reconnects automatically
  to the same interaction id when the server sends
  `interaction.requires_reconnection`. Duplex idle sessions terminate
  after 60s, so the app always completes the session when the timer ends.
- **Guess "not available on this server instance" (Day 4)** — the secret
  cookie lives in server memory; on serverless hosts a guess can land on a
  different instance than the session. Start a fresh Day 4 attempt and
  guess again (a durable store would fix this properly).

## Notes / limitations

- No auth, no database. Attempt history lives in `localStorage` only.
- Tool-call game state is recorded in server memory
  (`src/lib/session-store.ts`) — best-effort on serverless hosts; the
  browser also keeps its own copy, and a win is only shown when the server
  recorded the tool call.
- The original repo's day ordering in `challenges.md` differs from the
  12-day table used here (the build spec's table is authoritative); see
  `BUILD_NOTES.md`.
