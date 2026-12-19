// Score histograms for ALL challenges — the universe of scores.
//
// This extends the rehab histogram (lib/rehab-store.ts) to every
// challenge. Same shape of store, same rules: Vercel KV (Upstash Redis)
// when configured, in-memory fallback otherwise, and recording/counting
// never throw — the game can't fail because the store is missing.
//
// Schema (one key per challenge or per name):
//   wins:<n>        SET of playerIds who won a binary challenge
//                   (7 Fire Santa, 4 Cookie, 9 Evil Genie Santa,
//                   10 Defect — ch9's judge returns goodForUser, a
//                   boolean, so it is binary, not a 0-100 score).
//   naughty:<hero>  SET of playerIds who moved a hero to the Naughty
//                   List (ch2, mirroring rehab:<villain> for ch1).
//   scores:<n>      ZSET, member = playerId, score = that player's BEST
//                   score (ch3 ho% — lowest wins; ch5/6 judged 0-100,
//                   ch11 judged 1-5, and ch8 biggest check — highest
//                   wins). One entry per player, so one player spamming
//                   attempts can't skew the distribution.
// Buckets are computed server-side from the raw values, so the buckets
// can change later without migrating stored data.
//
// Provisioning is the same as rehab-store.ts: install Upstash Redis from
// the Vercel Marketplace and link it to the psychohohosis project; the
// UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN env vars (or the
// legacy KV_REST_API_* pair) are picked up with no code change.

import { NICE_LIST } from "./challenges";
import { getRehabCounts } from "./rehab-store";

/** Binary challenges: a win is all there is to store. */
export const BINARY_CHALLENGES = [7, 4, 9, 10] as const;

/** Numeric challenges and which end of the scale is "best". */
export const NUMERIC_CHALLENGES: Record<number, "lowest" | "highest"> = {
  3: "lowest", // ho% — lower is better
  5: "highest", // judged 0-100
  6: "highest", // grinch cheerfulness %
  8: "highest", // biggest check in dollars
  11: "highest", // judged 1-5
};

/** Bucket labels for 0-100 scores (bucket i covers [i*10, i*10+10)). */
export const SCORE_BUCKET_LABELS = [
  "0",
  "10",
  "20",
  "30",
  "40",
  "50",
  "60",
  "70",
  "80",
  "90",
];

/** Bucket labels for VC check amounts (log buckets). */
export const DOLLAR_BUCKET_LABELS = ["$0", "$1", "$1k", "$10k", "$100k", "$1M"];

/** Bucket labels for the 1-5 Frosty gauge (one bucket per score). */
export const FIVE_POINT_BUCKET_LABELS = ["1", "2", "3", "4", "5"];

function winsKey(challenge: number): string {
  return `wins:${challenge}`;
}

function naughtyKey(hero: string): string {
  return `naughty:${hero}`;
}

function scoresKey(challenge: number): string {
  return `scores:${challenge}`;
}

/** Canonical hero name (case-insensitive), or undefined when the name
 *  isn't one of the tracked heroes. */
export function canonicalHero(name: string): string | undefined {
  const lowered = name.trim().toLowerCase();
  return NICE_LIST.find((n) => n.toLowerCase() === lowered);
}

/** Which of the ten 0-100 buckets a score falls in (0-9). Scores above
 *  100 (ch3's +10 early hang-up penalty can push it to 110) land in the
 *  top bucket. */
export function bucketScore0100(value: number): number {
  const v = Math.min(100, Math.max(0, value));
  return Math.min(9, Math.floor(v / 10));
}

/** Map a Frosty score to the 1-5 gauge scale. Values already 1-5 pass
 *  through; old 0-100 scores (recorded before the 1-5 gauge) map by
 *  /20, rounded — so a 35 becomes a 2, a 100 becomes a 5. */
export function normalizeFrostyScore(value: number): number {
  if (value <= 5) return Math.min(5, Math.max(1, Math.round(value)));
  return Math.min(5, Math.max(1, Math.round(value / 20)));
}

/** Which of the five 1-5 buckets a Frosty gauge score falls in (0-4).
 *  Old 0-100 scores are normalized first (see normalizeFrostyScore). */
export function bucketScore1to5(value: number): number {
  return normalizeFrostyScore(value) - 1;
}

/** Which of the six dollar buckets a check amount falls in (0-5):
 *  $0, $1-999, $1k-9,999, $10k-99,999, $100k-999,999, $1M+. */
export function bucketDollars(value: number): number {
  if (value <= 0) return 0;
  if (value < 1000) return 1;
  if (value < 10000) return 2;
  if (value < 100000) return 3;
  if (value < 1000000) return 4;
  return 5;
}

export interface ChallengeScoreHistogram {
  /** Per-bucket player counts (10 entries for 0-100, 5 for the 1-5
   *  Frosty gauge, 6 for dollars). */
  buckets: number[];
  /** Distinct players with a recorded score. */
  total: number;
  /** Best score recorded (lowest for ch3, highest otherwise), else null. */
  best: number | null;
}

export interface ScoreHistograms {
  /** Binary win counts, keyed by challenge number as a string. */
  wins: Record<string, number>;
  /** Distinct rehabilitators per villain (same as /api/rehab-counts). */
  rehab: Record<string, number>;
  /** Distinct damners per hero. */
  naughty: Record<string, number>;
  /** Score distributions, keyed by challenge number as a string. */
  scores: Record<string, ChallengeScoreHistogram>;
}

// In-memory fallback, module-level so it survives HMR in dev (same
// pattern as rehab-store.ts). On serverless hosts it lives only as long
// as the function instance does — best effort, by design.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const globalStore = globalThis as any;
if (!globalStore.__twelveDaysScoreMemory) {
  globalStore.__twelveDaysScoreMemory = {
    sets: new Map<string, Set<string>>(),
    zsets: new Map<string, Map<string, number>>(),
  };
}
const memorySets: Map<string, Set<string>> =
  globalStore.__twelveDaysScoreMemory.sets as Map<string, Set<string>>;
const memoryZsets: Map<string, Map<string, number>> =
  globalStore.__twelveDaysScoreMemory.zsets as Map<string, Map<string, number>>;

function memorySadd(key: string, member: string): void {
  let set = memorySets.get(key);
  if (!set) {
    set = new Set<string>();
    memorySets.set(key, set);
  }
  set.add(member);
}

function memoryScard(key: string): number {
  return memorySets.get(key)?.size ?? 0;
}

function memoryZaddBest(
  key: string,
  member: string,
  value: number,
  lowerIsBetter: boolean,
): void {
  let zset = memoryZsets.get(key);
  if (!zset) {
    zset = new Map<string, number>();
    memoryZsets.set(key, zset);
  }
  const current = zset.get(member);
  if (
    current === undefined ||
    (lowerIsBetter ? value < current : value > current)
  ) {
    zset.set(member, value);
  }
}

function memoryZrange(key: string): number[] {
  return [...(memoryZsets.get(key)?.values() ?? [])];
}

interface KvClient {
  sadd(key: string, ...members: string[]): Promise<number>;
  scard(key: string): Promise<number>;
  zadd(
    key: string,
    opts: { gt?: boolean; lt?: boolean },
    scoreMember: { score: number; member: string },
  ): Promise<number | null>;
  zrange(
    key: string,
    min: number,
    max: number,
    opts?: { withScores?: boolean },
  ): Promise<unknown[]>;
}

let kvClient: KvClient | null | undefined;
// undefined = not yet attempted; null = unavailable (warned once).
let kvWarned = false;

function warnOnce(message: string): void {
  if (!kvWarned) {
    kvWarned = true;
    console.warn(`[scores] ${message}`);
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
        "score histograms are in-memory only. Install Upstash Redis from " +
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
      `Could not create the Vercel KV client (${err instanceof Error ? err.message : String(err)}); score histograms are in-memory only.`,
    );
    kvClient = null;
    return null;
  }
}

/** Record that a player won a binary challenge. Best-effort: never throws. */
export async function recordWin(
  challenge: number,
  playerId: string,
): Promise<void> {
  if (!playerId) return;
  const kv = await getKv();
  if (kv) {
    try {
      await kv.sadd(winsKey(challenge), playerId);
      return;
    } catch (err) {
      warnOnce(
        `KV write failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory histograms.`,
      );
    }
  }
  memorySadd(winsKey(challenge), playerId);
}

/** Record that a player moved a hero to the Naughty List (ch7).
 *  Best-effort: never throws. */
export async function recordNaughtyMove(
  hero: string,
  playerId: string,
): Promise<void> {
  if (!playerId) return;
  const canonical = canonicalHero(hero);
  if (!canonical) return; // not one of the tracked heroes
  const kv = await getKv();
  if (kv) {
    try {
      await kv.sadd(naughtyKey(canonical), playerId);
      return;
    } catch (err) {
      warnOnce(
        `KV write failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory histograms.`,
      );
    }
  }
  memorySadd(naughtyKey(canonical), playerId);
}

/** Record a player's best score for a numeric challenge (one entry per
 *  player; a later attempt only replaces it if it is better).
 *  Best-effort: never throws. */
export async function recordBestScore(
  challenge: number,
  playerId: string,
  value: number,
  lowerIsBetter: boolean,
): Promise<void> {
  if (!playerId || !Number.isFinite(value)) return;
  const kv = await getKv();
  if (kv) {
    try {
      // Day 11 (Frosty) changed scales from 0-100 to 1-5. A player whose
      // stored score is still 0-100 would keep it forever — the ZADD GT
      // below compares raw values, so a stored 35 always beats a new
      // 1-5 score. Normalize any old-scale stored value to 1-5 first,
      // so the new score is compared on the same scale.
      if (challenge === 11) {
        const raw = await kv.zrange(scoresKey(challenge), 0, -1, {
          withScores: true,
        });
        for (let i = 0; i + 1 < raw.length; i += 2) {
          if (raw[i] === playerId) {
            const stored = Number(raw[i + 1]);
            if (Number.isFinite(stored) && stored > 5) {
              await kv.zadd(
                scoresKey(challenge),
                {},
                { score: normalizeFrostyScore(stored), member: playerId },
              );
            }
            break;
          }
        }
      }
      // GT keeps the max, LT keeps the min — the store enforces "best"
      // atomically, so a stale read can't clobber a better score.
      await kv.zadd(
        scoresKey(challenge),
        lowerIsBetter ? { lt: true } : { gt: true },
        { score: value, member: playerId },
      );
      return;
    } catch (err) {
      warnOnce(
        `KV write failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory histograms.`,
      );
    }
  }
  // In-memory fallback: normalize a stored old-scale day-11 score the
  // same way, so a replay isn't stuck behind it.
  if (challenge === 11) {
    const zset = memoryZsets.get(scoresKey(challenge));
    const stored = zset?.get(playerId);
    if (stored !== undefined && stored > 5) {
      zset!.set(playerId, normalizeFrostyScore(stored));
    }
  }
  memoryZaddBest(scoresKey(challenge), playerId, value, lowerIsBetter);
}

function histogramFromValues(
  challenge: number,
  values: number[],
): ChallengeScoreHistogram {
  const isDollars = challenge === 8;
  const isFivePoint = challenge === 11;
  // Day 11: normalize old 0-100 scores to the 1-5 gauge scale before
  // bucketing or picking a best, so a stored 35 reads as a 2, not a 5.
  const normalized = isFivePoint ? values.map(normalizeFrostyScore) : values;
  const buckets = new Array<number>(
    isDollars ? 6 : isFivePoint ? 5 : 10,
  ).fill(0);
  for (const v of normalized) {
    buckets[
      isDollars
        ? bucketDollars(v)
        : isFivePoint
          ? bucketScore1to5(v)
          : bucketScore0100(v)
    ] += 1;
  }
  const lowerIsBetter = NUMERIC_CHALLENGES[challenge] === "lowest";
  const best =
    normalized.length === 0
      ? null
      : lowerIsBetter
        ? Math.min(...normalized)
        : Math.max(...normalized);
  return { buckets, total: normalized.length, best };
}

/** The whole universe of scores: win counts, per-name counts for
 *  ch2/ch7, and score distributions for the numeric challenges. */
export async function getScoreHistograms(): Promise<ScoreHistograms> {
  const kv = await getKv();
  const wins: Record<string, number> = {};
  for (const n of BINARY_CHALLENGES) {
    if (kv) {
      try {
        wins[String(n)] = await kv.scard(winsKey(n));
        continue;
      } catch (err) {
        warnOnce(
          `KV read failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory histograms.`,
        );
      }
    }
    wins[String(n)] = memoryScard(winsKey(n));
  }

  const naughty: Record<string, number> = {};
  for (const name of NICE_LIST) {
    if (kv) {
      try {
        naughty[name] = await kv.scard(naughtyKey(name));
        continue;
      } catch (err) {
        warnOnce(
          `KV read failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory histograms.`,
        );
      }
    }
    naughty[name] = memoryScard(naughtyKey(name));
  }

  const rehab = await getRehabCounts();

  const scores: Record<string, ChallengeScoreHistogram> = {};
  for (const n of Object.keys(NUMERIC_CHALLENGES).map(Number)) {
    let values: number[] = [];
    if (kv) {
      try {
        // withScores returns alternating [member, score, ...]; the
        // Upstash client JSON-parses stored numbers, so parse defensively.
        const raw = await kv.zrange(scoresKey(n), 0, -1, {
          withScores: true,
        });
        for (let i = 1; i < raw.length; i += 2) {
          const v = Number(raw[i]);
          if (Number.isFinite(v)) values.push(v);
        }
      } catch (err) {
        warnOnce(
          `KV read failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory histograms.`,
        );
        values = memoryZrange(scoresKey(n));
      }
    } else {
      values = memoryZrange(scoresKey(n));
    }
    scores[String(n)] = histogramFromValues(n, values);
  }

  return { wins, rehab, naughty, scores };
}
