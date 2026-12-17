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
}

const KEY = "twelve-days-of-ai:attempts";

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

/** The advent window: day 1 = Dec 13, day 11 = Dec 23, 2026. Outside the
 *  window the day is clamped (before Dec 13 → 1, after Dec 23 → 11). */
export function todayAdventDay(now: Date = new Date()): number {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(2026, 11, 13);
  const end = new Date(2026, 11, 23);
  if (d < start) return 1;
  if (d > end) return 11;
  return d.getDate() - 12;
}

/** Days with at least one stored attempt — i.e. completed challenges. */
export function completedDaySet(attempts: AttemptSummary[]): Set<number> {
  return new Set(attempts.map((a) => a.day));
}

/** The challenge the landing page should show: the first uncompleted day
 *  starting at `todayDay`, wrapping around to day 1 if needed. Returns
 *  null when all days are complete. */
export function pickCurrentDay(
  attempts: AttemptSummary[],
  todayDay: number,
): number | null {
  const done = completedDaySet(attempts);
  const days = CHALLENGES.map((c) => c.day).sort((a, b) => a - b);
  const startIdx = Math.max(0, days.indexOf(todayDay));
  for (let i = 0; i < days.length; i++) {
    const day = days[(startIdx + i) % days.length];
    if (!done.has(day)) return day;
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
