// Distinct-IP logging — how many DISTINCT network addresses have ever
// started a session, per challenge and overall.
//
// Richard asked Dec 19, 2026: "can I log distinct ips? I would like to
// know." This answers "how many different places is the game being
// played from", as a complement to the player-ID histograms (which count
// distinct browsers, not distinct networks).
//
// Privacy: ONLY a SHA-256 hash of the IP is ever stored. The raw address
// is never written to Redis, never logged, and never appears in a test
// fixture (tests use the TEST-NET ranges 203.0.113.x / 2001:db8::/32,
// which are reserved for documentation and never route anywhere).
//
// Schema: one Redis SET per challenge, plus one global SET.
//   ips:day:<n>   day n — distinct IP hashes that started a session
//                 on challenge <n>
//   ips:all       distinct IP hashes that started any session
// The count for a challenge is the set size — the same IP starting the
// same challenge twice still counts once.
//
// Recording happens at session creation (src/app/api/session/route.ts),
// from the `x-forwarded-for` header (first entry when comma-separated),
// and only for real sessions: test mode (test=true) never records, the
// same exclusion as the histograms and attempt counts. A missing or
// unparseable header records nothing and never fails the session.
//
// Accuracy caveat (told to Richard when the feature was proposed): an
// IP is a rough proxy for a person. Shared NAT (one household, one
// office, one CGNAT exit) undercounts — several players behind one
// address look like one. Mobile networks and VPNs overcount — one
// player whose address rotates looks like several. Best read alongside
// the player-ID counts, not instead of them.
//
// Store: Vercel KV (Upstash Redis) when it is configured, via
// @vercel/kv — same env vars and same fallback as rehab-store.ts /
// fail-store.ts / attempt-store.ts. When no store is configured this
// falls back to an in-memory best-effort record and logs a warning.
// Recording and counting are both best-effort and never throw: a
// store failure must never break session creation.

import { createHash } from "node:crypto";

function dayKey(day: number): string {
  return `ips:day:${day}`;
}

const GLOBAL_KEY = "ips:all";

/** SHA-256 hash of one IP address. The raw address never leaves this
 *  function — callers pass the header value, only the hash is stored. */
export function hashIp(ip: string): string {
  return createHash("sha256").update(ip.trim()).digest("hex");
}

// In-memory fallback, module-level so it survives HMR in dev (same
// pattern as rehab-store.ts). On serverless hosts it lives only as
// long as the function instance does — best effort, by design.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const globalStore = globalThis as any;
if (!globalStore.__twelveDaysIpMemory) {
  globalStore.__twelveDaysIpMemory = new Map<string, Set<string>>();
}
const memorySets: Map<string, Set<string>> =
  globalStore.__twelveDaysIpMemory as Map<string, Set<string>>;

function memoryRecord(key: string, hash: string): void {
  let set = memorySets.get(key);
  if (!set) {
    set = new Set<string>();
    memorySets.set(key, set);
  }
  set.add(hash);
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
    console.warn(`[ips] ${message}`);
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
        "distinct-IP counts are in-memory only. Install Upstash Redis from " +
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
      `Could not create the Vercel KV client (${err instanceof Error ? err.message : String(err)}); distinct-IP counts are in-memory only.`,
    );
    kvClient = null;
    return null;
  }
}

/** Record that a session was started on a challenge from one IP
 *  address. The address is hashed before anything is stored; the raw
 *  address is never kept. Best-effort: never throws. A missing/blank
 *  address or an out-of-range day records nothing. */
export async function recordSessionIp(
  day: number,
  ip: string,
): Promise<void> {
  if (!ip || !ip.trim()) return;
  if (!Number.isInteger(day) || day < 1 || day > 11) return;
  const hash = hashIp(ip);
  const kv = await getKv();
  if (kv) {
    try {
      await kv.sadd(dayKey(day), hash);
      await kv.sadd(GLOBAL_KEY, hash);
      return;
    } catch (err) {
      warnOnce(
        `KV write failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory IP counts.`,
      );
    }
  }
  memoryRecord(dayKey(day), hash);
  memoryRecord(GLOBAL_KEY, hash);
}

export interface IpCounts {
  /** Distinct IP hashes per challenge, keyed "1".."11". */
  byDay: Record<string, number>;
  /** Distinct IP hashes across all challenges. */
  total: number;
}

/** Distinct-IP counts per challenge and overall. */
export async function getIpCounts(): Promise<IpCounts> {
  const kv = await getKv();
  const byDay: Record<string, number> = {};
  for (let day = 1; day <= 11; day++) {
    if (kv) {
      try {
        byDay[String(day)] = await kv.scard(dayKey(day));
        continue;
      } catch (err) {
        warnOnce(
          `KV read failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory IP counts.`,
        );
      }
    }
    byDay[String(day)] = memoryCount(dayKey(day));
  }
  let total: number;
  if (kv) {
    try {
      total = await kv.scard(GLOBAL_KEY);
    } catch (err) {
      warnOnce(
        `KV read failed (${err instanceof Error ? err.message : String(err)}); falling back to in-memory IP counts.`,
      );
      total = memoryCount(GLOBAL_KEY);
    }
  } else {
    total = memoryCount(GLOBAL_KEY);
  }
  return { byDay, total };
}
