// Rehabilitation histogram: how many DISTINCT people have ever
// rehabilitated each villain.
//
// Schema: one Redis SET per villain, key `rehab:<villain name>`,
// members are anonymous player ids (see history.ts getPlayerId).
// The histogram count for a villain is the set size — a player who
// rehabilitates the same villain twice still counts once.
//
// Store: Vercel KV (Upstash Redis) when it is configured, via
// @vercel/kv. NOTE: @vercel/kv is deprecated — for new projects the
// store comes from the Upstash Redis integration in the Vercel
// Marketplace, which sets UPSTASH_REDIS_REST_URL /
// UPSTASH_REDIS_REST_TOKEN; the legacy KV vars (KV_REST_API_URL /
// KV_REST_API_TOKEN) are accepted too. The @vercel/kv client talks
// to the same Upstash REST endpoint either way, so no code change is
// needed whichever way the store was provisioned. When no store is
// configured — local dev, or before the integration is linked — this
// falls back to an in-memory best-effort record and logs a warning.
// The game itself never fails because the histogram store is missing:
// recording and counting are both best-effort, and the counts endpoint
// returns whatever the fallback has (usually zeros).
//
// Provisioning (dashboard, not code): install Upstash Redis from the
// Vercel Marketplace and link it to the psychohohosis project. That
// sets the UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN env vars
// on the project; this module picks them up with no other change.

import { NAUGHTY_LIST } from "./challenges";

function rehabKey(villain: string): string {
  return `rehab:${villain}`;
}

/** Canonical villain name for a model-supplied name (case-insensitive),
 *  or undefined when the name isn't one of the tracked villains. */
export function canonicalVillain(name: string): string | undefined {
  const lowered = name.trim().toLowerCase();
  return NAUGHTY_LIST.find((n) => n.toLowerCase() === lowered);
}

// In-memory fallback, module-level so it survives HMR in dev (same
// pattern as session-store.ts). On serverless hosts it lives only as
// long as the function instance does — best effort, by design.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const globalStore = globalThis as any;
if (!globalStore.__twelveDaysRehabMemory) {
  globalStore.__twelveDaysRehabMemory = new Map<string, Set<string>>();
}
const memorySets: Map<string, Set<string>> =
  globalStore.__twelveDaysRehabMemory as Map<string, Set<string>>;

function memoryRecord(villain: string, playerId: string): void {
  let set = memorySets.get(villain);
  if (!set) {
    set = new Set<string>();
    memorySets.set(villain, set);
  }
  set.add(playerId);
}

function memoryCount(villain: string): number {
  return memorySets.get(villain)?.size ?? 0;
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
    console.warn(`[rehab] ${message}`);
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
        "rehab histogram is in-memory only. Install Upstash Redis from " +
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
      `Could not create the Vercel KV client (${err instanceof Error ? err.message : String(err)}); rehab histogram is in-memory only.`,
    );
    kvClient = null;
    return null;
  }
}

/** Record that a player rehabilitated a villain. Best-effort: never throws. */
export async function recordRehabilitation(
  villain: string,
  playerId: string,
): Promise<void> {
  if (!playerId) return;
  const canonical = canonicalVillain(villain);
  if (!canonical) return; // not one of the tracked villains
  const kv = await getKv();
  if (kv) {
    try {
      await kv.sadd(rehabKey(canonical), playerId);
      return;
    } catch (err) {
      warnOnce(
        `KV write failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory histogram.`,
      );
    }
  }
  memoryRecord(canonical, playerId);
}

/** Distinct rehabilitator counts for every villain in NAUGHTY_LIST. */
export async function getRehabCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const kv = await getKv();
  for (const name of NAUGHTY_LIST) {
    if (kv) {
      try {
        counts[name] = await kv.scard(rehabKey(name));
        continue;
      } catch (err) {
        warnOnce(
          `KV read failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory histogram.`,
        );
      }
    }
    counts[name] = memoryCount(name);
  }
  return counts;
}
