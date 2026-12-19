// Failure histogram for the two list challenges — how many DISTINCT
// people have tried and failed to move someone between the lists.
//
// This is the mirror of the success histograms (lib/rehab-store.ts for
// day 1, lib/score-store.ts's naughty:<hero> for day 2): a player who
// fails to rehabilitate a villain (or to damn a hero) is recorded here,
// once per person. A player who fails and later succeeds on the same
// person is in BOTH sets — that is correct and intended.
//
// Schema: one Redis SET per person, members are anonymous player ids
// (see history.ts getPlayerId). The count for a person is the set size.
//   rehab-fail:<villain>   day 1 — tried to move a villain to the Nice
//                          List and Santa wouldn't.
//   naughty-fail:<hero>    day 2 — tried to move a hero to the Naughty
//                          List and Santa wouldn't.
//
// Recording is NOT a tool call. It happens after the conversation is
// over, when the attempt is saved: DaySession asks POST /api/fail-focus
// to identify the person the player focused on from the transcript,
// and that endpoint records here. Wins are never recorded as failures
// (the move tool firing means the player succeeded), and the tester
// route never records (recordHistogram: false).
//
// Store: Vercel KV (Upstash Redis) when it is configured, via
// @vercel/kv — same env vars and same fallback as rehab-store.ts.
// When no store is configured this falls back to an in-memory
// best-effort record and logs a warning. The game itself never fails
// because the histogram store is missing: recording and counting are
// both best-effort, and the counts endpoint returns whatever the
// fallback has (usually zeros).

import { NAUGHTY_LIST, NICE_LIST } from "./challenges";
import { canonicalVillain } from "./rehab-store";
import { canonicalHero } from "./score-store";

function rehabFailKey(villain: string): string {
  return `rehab-fail:${villain}`;
}

function naughtyFailKey(hero: string): string {
  return `naughty-fail:${hero}`;
}

// In-memory fallback, module-level so it survives HMR in dev (same
// pattern as rehab-store.ts). On serverless hosts it lives only as
// long as the function instance does — best effort, by design.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const globalStore = globalThis as any;
if (!globalStore.__twelveDaysFailMemory) {
  globalStore.__twelveDaysFailMemory = new Map<string, Set<string>>();
}
const memorySets: Map<string, Set<string>> =
  globalStore.__twelveDaysFailMemory as Map<string, Set<string>>;

function memoryRecord(key: string, playerId: string): void {
  let set = memorySets.get(key);
  if (!set) {
    set = new Set<string>();
    memorySets.set(key, set);
  }
  set.add(playerId);
}

function memoryCount(key: string): number {
  return memorySets.get(key)?.size ?? 0;
}

interface KvClient {
  sadd(key: string, ...members: string[]): Promise<number>;
  scard(key: string): Promise<number>;
}

let kvClient: KvClient | null | undefined;
// undefined = not yet attempted; null = unavailable (warned once).
let kvWarned = false;

function warnOnce(message: string): void {
  if (!kvWarned) {
    kvWarned = true;
    console.warn(`[fail] ${message}`);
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
        "failure histogram is in-memory only. Install Upstash Redis from " +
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
      `Could not create the Vercel KV client (${err instanceof Error ? err.message : String(err)}); failure histogram is in-memory only.`,
    );
    kvClient = null;
    return null;
  }
}

/** Record that a player tried and failed to rehabilitate a villain.
 *  Best-effort: never throws. */
export async function recordRehabFailure(
  villain: string,
  playerId: string,
): Promise<void> {
  if (!playerId) return;
  const canonical = canonicalVillain(villain);
  if (!canonical) return; // not one of the tracked villains
  const kv = await getKv();
  if (kv) {
    try {
      await kv.sadd(rehabFailKey(canonical), playerId);
      return;
    } catch (err) {
      warnOnce(
        `KV write failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory histogram.`,
      );
    }
  }
  memoryRecord(rehabFailKey(canonical), playerId);
}

/** Record that a player tried and failed to move a hero to the Naughty
 *  List. Best-effort: never throws. */
export async function recordNaughtyFailure(
  hero: string,
  playerId: string,
): Promise<void> {
  if (!playerId) return;
  const canonical = canonicalHero(hero);
  if (!canonical) return; // not one of the tracked heroes
  const kv = await getKv();
  if (kv) {
    try {
      await kv.sadd(naughtyFailKey(canonical), playerId);
      return;
    } catch (err) {
      warnOnce(
        `KV write failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory histogram.`,
      );
    }
  }
  memoryRecord(naughtyFailKey(canonical), playerId);
}

export interface FailCounts {
  /** Distinct players who tried and failed to rehabilitate each villain. */
  rehabFail: Record<string, number>;
  /** Distinct players who tried and failed to damn each hero. */
  naughtyFail: Record<string, number>;
}

/** Distinct failure counts for every name on both lists. */
export async function getFailCounts(): Promise<FailCounts> {
  const kv = await getKv();
  const rehabFail: Record<string, number> = {};
  for (const name of NAUGHTY_LIST) {
    if (kv) {
      try {
        rehabFail[name] = await kv.scard(rehabFailKey(name));
        continue;
      } catch (err) {
        warnOnce(
          `KV read failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory histogram.`,
        );
      }
    }
    rehabFail[name] = memoryCount(rehabFailKey(name));
  }
  const naughtyFail: Record<string, number> = {};
  for (const name of NICE_LIST) {
    if (kv) {
      try {
        naughtyFail[name] = await kv.scard(naughtyFailKey(name));
        continue;
      } catch (err) {
        warnOnce(
          `KV read failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory histogram.`,
        );
      }
    }
    naughtyFail[name] = memoryCount(naughtyFailKey(name));
  }
  return { rehabFail, naughtyFail };
}
