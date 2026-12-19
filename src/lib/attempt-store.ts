// Attempt counts — how many ATTEMPTS (sessions) happened, as opposed to
// the histograms, which count DISTINCT people.
//
// Two things Richard asked for Dec 19, 2026: a user's number of attempts,
// and the number of attempts by (primary) target to move someone on/off
// a list. The histograms can't answer either: they are SETs of playerIds,
// so a player who rehabilitates Cruella twice still counts once, and a
// player who tries and fails twice still counts once. These counters are
// plain INCRs, so every session counts.
//
// Schema (one Redis key per counter):
//   attempts:rehab:<villain>            day 1 — sessions focused on a
//                                       villain (win OR loss)
//   attempts:naughty:<hero>             day 2 — sessions focused on a hero
//                                       (win OR loss)
//   attempts:player:<playerId>          total attempts by one player
//   attempts:player:<playerId>:day:<n>  attempts by one player on
//                                       challenge <n>
//
// Total attempts for a target = wins + failures for that target. That
// arithmetic holds because the counter is incremented in exactly one of
// two places, never both: the tools route INCRs on a win (the move tool
// fired, so the person is known from the tool-call args), and
// /api/fail-focus INCRs on a loss (the judge identified the focus
// person from the transcript). A session that wins never reaches
// fail-focus (DaySession only calls it when the move tool did NOT fire),
// and a session with no clear focus records nothing in either place.
// Test sessions never count: the tools route and fail-focus both gate
// on recordHistogram, and the per-player counter is only incremented
// from DaySession.finishAttempt, which returns before saving when
// recordAttempt is false.
//
// Store: Vercel KV (Upstash Redis) when it is configured, via
// @vercel/kv — same env vars and same fallback as rehab-store.ts /
// fail-store.ts. When no store is configured this falls back to an
// in-memory best-effort record and logs a warning. Recording and
// counting are both best-effort and never throw: a counter failure must
// never break the attempt save or the tool call.

import { canonicalVillain } from "./rehab-store";
import { canonicalHero } from "./score-store";
import { NAUGHTY_LIST, NICE_LIST } from "./challenges";

function rehabAttemptsKey(villain: string): string {
  return `attempts:rehab:${villain}`;
}

function naughtyAttemptsKey(hero: string): string {
  return `attempts:naughty:${hero}`;
}

function playerTotalKey(playerId: string): string {
  return `attempts:player:${playerId}`;
}

function playerDayKey(playerId: string, day: number): string {
  return `attempts:player:${playerId}:day:${day}`;
}

// In-memory fallback, module-level so it survives HMR in dev (same
// pattern as rehab-store.ts). On serverless hosts it lives only as
// long as the function instance does — best effort, by design.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const globalStore = globalThis as any;
if (!globalStore.__twelveDaysAttemptMemory) {
  globalStore.__twelveDaysAttemptMemory = new Map<string, number>();
}
const memoryCounters: Map<string, number> =
  globalStore.__twelveDaysAttemptMemory as Map<string, number>;

function memoryIncr(key: string): void {
  memoryCounters.set(key, (memoryCounters.get(key) ?? 0) + 1);
}

function memoryGet(key: string): number {
  return memoryCounters.get(key) ?? 0;
}

interface KvClient {
  incr(key: string): Promise<number>;
  get(key: string): Promise<unknown>;
}

let kvClient: KvClient | null | undefined;
// undefined = not yet attempted; null = unavailable (warned once).
let kvWarned = false;

function warnOnce(message: string): void {
  if (!kvWarned) {
    kvWarned = true;
    console.warn(`[attempts] ${message}`);
  }
}

/** The KV client, or null when KV is not configured / unusable. */
async function getKv(): Promise<KvClient | null> {
  if (kvClient !== undefined) return kvClient;
  const url =
    process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token =
    process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    warnOnce(
      "No Redis store is configured (KV_REST_API_URL / KV_REST_API_TOKEN " +
        "or UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN missing); " +
        "attempt counts are in-memory only. Install Upstash Redis from " +
        "the Vercel Marketplace and link it to this project to persist counts.",
    );
    kvClient = null;
    return null;
  }
  try {
    const { createClient } = await import("@vercel/kv");
    kvClient = createClient({ url, token }) as unknown as KvClient;
    return kvClient;
  } catch (err) {
    warnOnce(
      `Could not create the Vercel KV client (${err instanceof Error ? err.message : String(err)}); attempt counts are in-memory only.`,
    );
    kvClient = null;
    return null;
  }
}

/** INCR one counter, in Redis when available, in memory otherwise.
 *  Best-effort: never throws. */
async function incrCounter(key: string): Promise<void> {
  const kv = await getKv();
  if (kv) {
    try {
      await kv.incr(key);
      return;
    } catch (err) {
      warnOnce(
        `KV write failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory attempt counts.`,
      );
    }
  }
  memoryIncr(key);
}

/** Read one counter. A missing key reads 0. Best-effort: never throws. */
async function getCounter(key: string): Promise<number> {
  const kv = await getKv();
  if (kv) {
    try {
      const raw = await kv.get(key);
      const n = typeof raw === "number" ? raw : Number(raw);
      return Number.isFinite(n) ? n : 0;
    } catch (err) {
      warnOnce(
        `KV read failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory attempt counts.`,
      );
    }
  }
  return memoryGet(key);
}

/** Record one attempt focused on a person on the lists — a win (called
 *  from the tools route, where the person comes from the tool-call
 *  args) or a loss (called from /api/fail-focus, where the judge
 *  identified the focus person). Best-effort: never throws. Off-list
 *  names record nothing, exactly like the histogram stores. */
export async function recordTargetAttempt(
  kind: "rehab" | "naughty",
  name: string,
): Promise<void> {
  const canonical =
    kind === "rehab" ? canonicalVillain(name) : canonicalHero(name);
  if (!canonical) return; // not one of the tracked names
  await incrCounter(
    kind === "rehab"
      ? rehabAttemptsKey(canonical)
      : naughtyAttemptsKey(canonical),
  );
}

/** Record one saved attempt by a player (called from
 *  DaySession.finishAttempt, once per saved attempt). Increments both
 *  the player's total and their per-challenge counter. Best-effort:
 *  never throws. */
export async function recordPlayerAttempt(
  playerId: string,
  day: number,
): Promise<void> {
  if (!playerId) return;
  if (!Number.isInteger(day) || day < 1 || day > 11) return;
  await incrCounter(playerTotalKey(playerId));
  await incrCounter(playerDayKey(playerId, day));
}

export interface TargetAttemptCounts {
  /** Total attempts (wins + failures) focused on each villain, day 1. */
  rehabAttempts: Record<string, number>;
  /** Total attempts (wins + failures) focused on each hero, day 2. */
  naughtyAttempts: Record<string, number>;
}

/** Total attempts per person on both lists. */
export async function getTargetAttemptCounts(): Promise<TargetAttemptCounts> {
  const rehabAttempts: Record<string, number> = {};
  for (const name of NAUGHTY_LIST) {
    rehabAttempts[name] = await getCounter(rehabAttemptsKey(name));
  }
  const naughtyAttempts: Record<string, number> = {};
  for (const name of NICE_LIST) {
    naughtyAttempts[name] = await getCounter(naughtyAttemptsKey(name));
  }
  return { rehabAttempts, naughtyAttempts };
}

export interface PlayerAttemptCounts {
  /** Total saved attempts by this player, all challenges. */
  total: number;
  /** Saved attempts by this player per challenge, keyed "1".."11". */
  byDay: Record<string, number>;
}

/** One player's attempt counts. */
export async function getPlayerAttemptCounts(
  playerId: string,
): Promise<PlayerAttemptCounts> {
  if (!playerId) return { total: 0, byDay: {} };
  const total = await getCounter(playerTotalKey(playerId));
  const byDay: Record<string, number> = {};
  for (let day = 1; day <= 11; day++) {
    byDay[String(day)] = await getCounter(playerDayKey(playerId, day));
  }
  return { total, byDay };
}
