import { NextResponse } from "next/server";
import {
  getPlayerAttemptCounts,
  getTargetAttemptCounts,
  recordPlayerAttempt,
} from "@/lib/attempt-store";

// Always fresh — counts change whenever someone plays.
export const dynamic = "force-dynamic";

/**
 * GET /api/attempt-counts[?playerId=...]
 *
 * Returns { rehabAttempts: { villainName: totalAttempts },
 *           naughtyAttempts: { heroName: totalAttempts } } — how many
 * sessions were focused on each person on the lists (wins + failures;
 * see lib/attempt-store.ts for why that arithmetic holds). With a
 * ?playerId= query param it also returns
 * { player: { total, byDay: { "1": n, ... } } } — that player's saved
 * attempts, total and per challenge. Counts come from Vercel KV when
 * configured, otherwise from the in-memory fallback (see
 * lib/attempt-store.ts). No existing endpoint was touched.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const playerId = searchParams.get("playerId") ?? "";
  const targets = await getTargetAttemptCounts();
  if (playerId) {
    const player = await getPlayerAttemptCounts(playerId);
    return NextResponse.json({ ...targets, player });
  }
  return NextResponse.json(targets);
}

/**
 * POST /api/attempt-counts { playerId, challenge, recordHistogram }
 *
 * Records one saved attempt by a player (called fire-and-forget from
 * DaySession.finishAttempt, once per saved attempt). Increments the
 * player's total and per-challenge counters. The tester route sends
 * recordHistogram: false, so test sessions never count. Best-effort:
 * a missing playerId or a store failure returns { recorded: false }
 * instead of failing the game.
 */
export async function POST(request: Request) {
  let body: {
    playerId?: unknown;
    challenge?: unknown;
    recordHistogram?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const challenge =
    typeof body.challenge === "number" ? body.challenge : NaN;
  if (!Number.isInteger(challenge) || challenge < 1 || challenge > 11) {
    return NextResponse.json(
      { error: "challenge (1-11) is required." },
      { status: 400 },
    );
  }

  // Tester sessions and anonymous calls never record — but they still
  // succeed, so the game never breaks on a recording detail.
  const recordHistogram = body.recordHistogram !== false;
  const playerId = typeof body.playerId === "string" ? body.playerId : "";
  if (!recordHistogram || !playerId) {
    return NextResponse.json({ recorded: false });
  }

  try {
    await recordPlayerAttempt(playerId, challenge);
    return NextResponse.json({ recorded: true });
  } catch (err) {
    // Recording must never fail the game.
    console.warn(
      `[attempts] record failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return NextResponse.json({ recorded: false });
  }
}
