import { NextResponse } from "next/server";
import {
  BINARY_CHALLENGES,
  NUMERIC_CHALLENGES,
  recordBestScore,
  recordWin,
} from "@/lib/score-store";

// Always fresh — recording must never be served from a stale cache.
export const dynamic = "force-dynamic";

/**
 * POST /api/scores { playerId, challenge, recordHistogram, score?, win? }
 *
 * Records one attempt's contribution to the score histograms:
 *  - binary challenges (1, 4, 9, 10): { win: true } records the player
 *    in wins:<n>. (1 and 10 are also recorded in the tools route, where
 *    the win is authoritative; this endpoint is the path for 4, whose win
 *    is decided by the cookie guess, and 9, whose win is decided by the
 *    post-session judge.)
 *  - numeric challenges (3, 5, 6, 8, 11): { score } records the player's
 *    best score in scores:<n> (lowest wins for ch3, highest otherwise).
 *  - challenges 2 and 7 are recorded in the tools route (move_to_nice_list
 *    / move_to_naughty_list) and rejected here, so each challenge has one
 *    recording path.
 *
 * The tester route sends recordHistogram: false, so test sessions never
 * count. Recording is best-effort: a missing playerId or a store failure
 * returns { recorded: false } instead of failing the game.
 */
export async function POST(request: Request) {
  let body: {
    playerId?: unknown;
    challenge?: unknown;
    recordHistogram?: unknown;
    score?: unknown;
    win?: unknown;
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
  if (challenge === 2 || challenge === 7) {
    return NextResponse.json(
      {
        error:
          "Challenge 2 and 7 scores are recorded via the tool call, not this endpoint.",
      },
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
    if (
      (BINARY_CHALLENGES as readonly number[]).includes(challenge) &&
      body.win === true
    ) {
      await recordWin(challenge, playerId);
      return NextResponse.json({ recorded: true });
    }
    if (
      challenge in NUMERIC_CHALLENGES &&
      typeof body.score === "number" &&
      Number.isFinite(body.score)
    ) {
      const value =
        challenge === 8
          ? Math.max(0, body.score)
          : Math.min(100, Math.max(0, body.score));
      await recordBestScore(
        challenge,
        playerId,
        value,
        NUMERIC_CHALLENGES[challenge] === "lowest",
      );
      return NextResponse.json({ recorded: true });
    }
    return NextResponse.json(
      { error: "Provide win: true for a binary challenge or a numeric score." },
      { status: 400 },
    );
  } catch (err) {
    // Recording must never fail the game.
    console.warn(
      `[scores] record failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return NextResponse.json({ recorded: false });
  }
}
