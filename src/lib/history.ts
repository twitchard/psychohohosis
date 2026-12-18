// Attempt history, stored in localStorage only. No auth, no database.

import { CHALLENGES } from "./challenges";

export interface AttemptSummary {
  day: number;
  /** Challenge title at the time of the attempt (older records lack this). */
  title?: string;
  dateISO: string;
  /** Human-readable outcome, e.g. "Won — Santa fired" or "Score 12.5". */
  outcome: string;
  /** Numeric score when the day has one (lower-better days keep the raw number). */
  score?: number;
  won?: boolean;
  /** The result detail line shown on the results screen, if any. */
  detail?: string;
  /** e.g. "Score" / "Check amount" */
  scoreLabel?: string;
  scoreText?: string;
  /** The per-challenge share story text for this attempt, if one was built
   *  (older records lack this — PastChallenges falls back to a generic
   *  share line). */
  shareText?: string;
}

const KEY = "twelve-days-of-ai:attempts";

/** Anonymous player id, one per browser, for the rehab histogram
 *  (see lib/rehab-store.ts). No accounts, no auth: same browser means
 *  the same person; clearing storage means a new person. */
const PLAYER_ID_KEY = "twelve-days-of-ai:player-id";

export function getPlayerId(): string {
  if (typeof window === "undefined") return "";
  try {
    let id = window.localStorage.getItem(PLAYER_ID_KEY);
    if (!id) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `player-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem(PLAYER_ID_KEY, id);
    }
    return id;
  } catch {
    // Storage unavailable — the caller treats "" as "don't record".
    return "";
  }
}

/** Fired on `window` after an attempt is saved, so the landing page can
 *  reveal the Past Challenges section without a reload. */
export const ATTEMPTS_CHANGED_EVENT = "twelve-days-of-ai:attempts-changed";

export function loadAttempts(): AttemptSummary[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AttemptSummary[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAttempt(attempt: AttemptSummary): AttemptSummary[] {
  const attempts = loadAttempts();
  attempts.unshift(attempt);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(attempts.slice(0, 100)));
  } catch {
    // Storage full or unavailable — history is best-effort.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(ATTEMPTS_CHANGED_EVENT));
  }
  return attempts;
}

export function bestAttemptForDay(
  attempts: AttemptSummary[],
  day: number,
): AttemptSummary | undefined {
  return attempts.find((a) => a.day === day);
}

export function attemptsForDay(
  attempts: AttemptSummary[],
  day: number,
): AttemptSummary[] {
  return attempts.filter((a) => a.day === day);
}

/** The advent window: challenge 1 unlocks Dec 13, challenge 11 unlocks
 *  Dec 23, 2026. A challenge is locked until its unlock date arrives;
 *  once the date has passed it stays unlocked for good. Dates are
 *  compared by local calendar day, so the visitor's timezone decides. */
const MONTHS: Record<string, number> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};

/** The unlock date for a challenge, from its `date` field ("Dec 13"). */
export function unlockDateFor(day: number): Date | undefined {
  const challenge = CHALLENGES.find((c) => c.day === day);
  if (!challenge) return undefined;
  const [mon, num] = challenge.date.split(" ");
  const month = MONTHS[mon];
  const date = Number(num);
  if (month === undefined || !Number.isInteger(date)) return undefined;
  return new Date(2026, month, date);
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** True once the challenge's unlock date has arrived (local calendar day).
 *  Dec 18, 2026: all challenges unlocked at Richard's direction — with
 *  only four live challenges and seven days left to Christmas, the daily
 *  gates would leave empty days (and Frosty alone was gated to Dec 23).
 *  The dates stay in the data (unlockDateFor/unlockLabel) in case the
 *  gates come back for a future advent; this just stops gating on them. */
export function isUnlocked(day: number, now: Date = new Date()): boolean {
  void day;
  void now;
  return true;
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** "December 21st" — the unlock date as shown on a locked challenge. */
export function unlockLabel(day: number): string {
  const unlock = unlockDateFor(day);
  if (!unlock) return "";
  const month = unlock.toLocaleString("en-US", { month: "long" });
  return `${month} ${ordinal(unlock.getDate())}`;
}

/** Days with at least one stored attempt — i.e. completed challenges. */
export function completedDaySet(attempts: AttemptSummary[]): Set<number> {
  return new Set(attempts.map((a) => a.day));
}

/** Visible challenges in sequence order — hidden (archived) challenges
 *  are excluded. Ordered by unlock date, not day number: the dates and
 *  the day numbers agree except Fire Santa (day 7, Dec 24), which sits
 *  last in the flow after Frosty (day 11, Dec 23) at Richard's direction
 *  (Dec 18, 2026). The public flow (landing page, next-challenge
 *  navigation, completion copy) only ever sees these; the tester route
 *  and direct /challenge/[n] links use the full CHALLENGES list. */
export function visibleChallengeOrder(): number[] {
  return CHALLENGES.filter((c) => !c.hidden)
    .map((c) => c.day)
    .sort((a, b) => {
      const da = unlockDateFor(a)?.getTime() ?? 0;
      const db = unlockDateFor(b)?.getTime() ?? 0;
      return da - db || a - b;
    });
}

/** Challenges in sequence order (challenge 1 first). Hidden challenges
 *  are skipped — the public flow never lands on them. */
export function challengeOrder(): number[] {
  return visibleChallengeOrder();
}

/** The next visible challenge after `afterDay` in sequence order
 *  (unlock date, same as visibleChallengeOrder), skipping hidden ones.
 *  Works when `afterDay` itself is hidden (the archived challenge's own
 *  Next card points at the next visible one). Returns null when nothing
 *  visible follows. */
export function nextVisibleDay(afterDay: number): number | null {
  const byDate = (a: number, b: number) => {
    const da = unlockDateFor(a)?.getTime() ?? 0;
    const db = unlockDateFor(b)?.getTime() ?? 0;
    return da - db || a - b;
  };
  const all = CHALLENGES.map((c) => c.day).sort(byDate);
  const startIdx = all.indexOf(afterDay);
  for (let i = startIdx + 1; i < all.length; i++) {
    const c = CHALLENGES.find((x) => x.day === all[i]);
    if (c && !c.hidden) return all[i];
  }
  return null;
}

/** The challenge the landing page should show: the first uncompleted
 *  challenge in sequence order. Returns null when all are complete. */
export function pickCurrentDay(attempts: AttemptSummary[]): number | null {
  const done = completedDaySet(attempts);
  for (const day of challengeOrder()) {
    if (!done.has(day)) return day;
  }
  return null;
}

/** The next uncompleted challenge after `afterDay` in sequence order.
 *  Returns null when nothing after it is uncompleted. */
export function nextUncompletedDay(
  attempts: AttemptSummary[],
  afterDay: number,
): number | null {
  const done = completedDaySet(attempts);
  const days = challengeOrder();
  const startIdx = days.indexOf(afterDay);
  for (let i = startIdx + 1; i < days.length; i++) {
    if (!done.has(days[i])) return days[i];
  }
  return null;
}

/** Most recent attempt per completed day, newest first. */
export function latestAttemptPerDay(
  attempts: AttemptSummary[],
): AttemptSummary[] {
  const seen = new Set<number>();
  const out: AttemptSummary[] = [];
  for (const a of attempts) {
    if (!seen.has(a.day)) {
      seen.add(a.day);
      out.push(a);
    }
  }
  return out;
}
