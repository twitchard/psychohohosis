import { NextResponse } from "next/server";
import { getScoreHistograms } from "@/lib/score-store";

// Always fresh — histograms change whenever anyone plays.
export const dynamic = "force-dynamic";

/**
 * GET /api/score-histograms
 *
 * Returns the whole universe of scores in one call:
 *   { wins: { "1": n, "4": n, "9": n, "10": n },
 *     rehab: { villainName: distinctCount },
 *     naughty: { heroName: distinctCount },
 *     scores: { "3": { buckets: [n×10], total, best }, "5": …, "6": …,
 *               "8": { buckets: [n×6], total, best }, "11": … } }
 * 0-100 scores bucket in 10s; VC dollars bucket in log buckets
 * ($0, $1-999, $1k-9,999, $10k-99,999, $100k-999,999, $1M+).
 * Counts come from Vercel KV when configured, otherwise from the
 * in-memory fallback (see lib/score-store.ts).
 */
export async function GET() {
  const histograms = await getScoreHistograms();
  return NextResponse.json(histograms);
}
