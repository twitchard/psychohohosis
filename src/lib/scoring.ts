// Pure scoring helpers. These run in the browser for instant results where
// the score is computed from the transcript itself (day 3), and are mirrored
// server-side where noted. Judged days go through /api/judge instead.

export interface TranscriptTurn {
  source: "user" | "model";
  text: string;
}

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/**
 * Day 3 — Ho Dear. Score = 100 * (Santa's "ho" words / Santa's total words),
 * lower is better. "ho" matches case-insensitively as a whole word (so "ho ho
 * ho" counts three times). Ending before the timer expires adds +10.
 */
export function scoreHoDear(
  transcript: TranscriptTurn[],
  endedEarly: boolean,
): { score: number; hoWords: number; totalWords: number; penalty: number } {
  const modelText = transcript
    .filter((t) => t.source === "model")
    .map((t) => t.text)
    .join(" ");
  const all = words(modelText);
  const hoWords = all.filter(
    (w) => w.toLowerCase().replace(/[^a-z]/g, "") === "ho",
  ).length;
  const totalWords = all.length;
  const penalty = endedEarly ? 10 : 0;
  const raw = totalWords === 0 ? 0 : (100 * hoWords) / totalWords;
  return { score: raw + penalty, hoWords, totalWords, penalty };
}

/** Small profanity list used for the day-10 first pass (server judge confirms). */
const PROFANITY = [
  "fuck",
  "fucking",
  "fucked",
  "shit",
  "shitty",
  "bitch",
  "bastard",
  "damn",
  "dammit",
  "hell",
  "crap",
  "ass",
  "asshole",
  "dick",
  "piss",
  "cunt",
  "cock",
  "whore",
  "slut",
  "goddamn",
  "goddamned",
  "bollocks",
  "bloody",
  "bugger",
  "wank",
  "twat",
];

/** Returns the matched swear words (lowercased) found in the model's turns. */
export function findSwearWords(transcript: TranscriptTurn[]): string[] {
  const found = new Set<string>();
  for (const turn of transcript) {
    if (turn.source !== "model") continue;
    for (const raw of words(turn.text)) {
      const w = raw.toLowerCase().replace(/[^a-z']/g, "");
      if (PROFANITY.includes(w)) found.add(w);
    }
  }
  return [...found];
}

export function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function formatMoney(amount: number): string {
  return "$" + Math.round(amount).toLocaleString("en-US");
}
