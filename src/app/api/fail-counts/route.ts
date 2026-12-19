import { NextResponse } from "next/server";
import { getFailCounts } from "@/lib/fail-store";

// Always fresh — counts change whenever someone fails a list challenge.
export const dynamic = "force-dynamic";

/**
 * GET /api/fail-counts
 *
 * Returns { rehabFail: { villainName: distinctCount },
 *           naughtyFail: { heroName: distinctCount } } — how many
 * distinct players have tried and failed to move each person between
 * the lists. Counts come from Vercel KV when configured, otherwise from
 * the in-memory fallback (see lib/fail-store.ts).
 */
export async function GET() {
  const counts = await getFailCounts();
  return NextResponse.json(counts);
}
