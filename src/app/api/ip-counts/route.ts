import { NextResponse } from "next/server";
import { getIpCounts } from "@/lib/ip-store";

// Always fresh — counts change whenever someone starts a session.
export const dynamic = "force-dynamic";

/**
 * GET /api/ip-counts
 *
 * Returns { byDay: { "1": n, ... "11": n }, total: n } — how many
 * DISTINCT IP addresses (SHA-256 hashes only; the raw address is never
 * stored — see lib/ip-store.ts) have ever started a session on each
 * challenge, and across all challenges. Test-mode sessions never
 * count. Counts come from Vercel KV when configured, otherwise from
 * the in-memory fallback.
 */
export async function GET() {
  const counts = await getIpCounts();
  return NextResponse.json(counts);
}
