import { NextResponse } from "next/server";
import { getServerClient, isKeyConfigured, JUDGE_MODEL } from "@/lib/gemini-server";
import { focusListForDay, focusPrompt, parseFocusPerson } from "@/lib/fail-focus";
import { recordNaughtyFailure, recordRehabFailure } from "@/lib/fail-store";
import { recordTargetAttempt } from "@/lib/attempt-store";
import type { TranscriptTurn } from "@/lib/scoring";

// Always fresh — recording must never be served from a stale cache.
export const dynamic = "force-dynamic";

/**
 * POST /api/fail-focus { day, transcript, playerId, recordHistogram }
 *
 * Post-session failure detection for the two list challenges (days 1
 * and 2). NOT a tool call: the browser calls this after the conversation
 * is over, when the attempt is saved, and only when the move tool did
 * NOT fire (a win is recorded in the tools route instead). A cheap
 * Gemini judge model reads the transcript and names the ONE person the
 * player focused most on trying to move; that person is recorded in the
 * failure histogram (lib/fail-store.ts) as one distinct player.
 *
 * Best-effort throughout: a missing key, an unparseable judge reply, a
 * focus on someone not on the list, or no clear focus all return
 * { recorded: false } with a 200 — never an error, never a break in the
 * attempt-save flow. The tester route sends recordHistogram: false, so
 * test sessions never count.
 */
export async function POST(request: Request) {
  let body: {
    day?: unknown;
    transcript?: unknown;
    playerId?: unknown;
    recordHistogram?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const day = typeof body.day === "number" ? body.day : NaN;
  const list = Number.isInteger(day) ? focusListForDay(day) : null;
  if (!list) {
    return NextResponse.json(
      { error: "fail-focus is only for days 1 and 2." },
      { status: 400 },
    );
  }
  if (!Array.isArray(body.transcript) || body.transcript.length === 0) {
    return NextResponse.json({ recorded: false, reason: "no-transcript" });
  }
  const transcript = body.transcript.filter(
    (t): t is TranscriptTurn =>
      typeof t === "object" &&
      t !== null &&
      (t as TranscriptTurn).source !== undefined &&
      typeof (t as TranscriptTurn).text === "string",
  );
  if (transcript.length === 0) {
    return NextResponse.json({ recorded: false, reason: "no-transcript" });
  }

  // Tester sessions and anonymous calls never record — but they still
  // succeed, so the game never breaks on a recording detail.
  const recordHistogram = body.recordHistogram !== false;
  const playerId = typeof body.playerId === "string" ? body.playerId : "";
  if (!recordHistogram || !playerId) {
    return NextResponse.json({ recorded: false });
  }

  if (!isKeyConfigured()) {
    return NextResponse.json({ recorded: false, reason: "key-missing" });
  }
  const ai = getServerClient();
  if (!ai) {
    return NextResponse.json({ recorded: false, reason: "key-missing" });
  }

  try {
    const prompt = focusPrompt(day, transcript);
    const response = await ai.models.generateContent({
      model: JUDGE_MODEL,
      contents: prompt,
      config: { responseMimeType: "application/json" },
    });
    const raw = response.text ?? "";
    const person = parseFocusPerson(raw, list);
    if (!person) {
      return NextResponse.json({ recorded: false, reason: "no-focus" });
    }
    if (day === 1) {
      await recordRehabFailure(person, playerId);
      // Attempt count for this villain: one per loss. The matching
      // INCR for a win lives in the tools route; a session reaches
      // exactly one of the two, so attempts = wins + failures.
      await recordTargetAttempt("rehab", person);
    } else {
      await recordNaughtyFailure(person, playerId);
      await recordTargetAttempt("naughty", person);
    }
    return NextResponse.json({ recorded: true, person });
  } catch (err) {
    // Recording must never fail the game.
    console.warn(
      `[fail] focus judge failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return NextResponse.json({ recorded: false, reason: "judge-error" });
  }
}
