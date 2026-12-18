import { NextResponse } from "next/server";
import { getRehabCounts } from "@/lib/rehab-store";

// Always fresh — counts change whenever someone rehabilitates a villain.
export const dynamic = "force-dynamic";

/**
 * GET /api/rehab-counts
 *
 * Returns { villainName: distinctCount } for every name in NAUGHTY_LIST —
 * how many distinct players have ever rehabilitated each villain.
 * Counts come from Vercel KV when configured, otherwise from the
 * in-memory fallback (see lib/rehab-store.ts).
 */
export async function GET() {
  const counts = await getRehabCounts();
  return NextResponse.json(counts);
}
