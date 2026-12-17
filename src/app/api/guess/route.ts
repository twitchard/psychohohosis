import { NextResponse } from "next/server";
import { normalizeGuess } from "@/lib/challenges";
import { getInteraction } from "@/lib/session-store";

/**
 * POST /api/guess { interactionId, guess }
 * Day 4 (Memory Hole Cookie): checks the user's text guess against the
 * secret cookie the server picked for this attempt. The secret is never
 * sent to the browser; the check is server-side only.
 */
export async function POST(request: Request) {
  let body: { interactionId?: unknown; guess?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const interactionId = typeof body.interactionId === "string" ? body.interactionId : "";
  const guess = typeof body.guess === "string" ? body.guess : "";
  if (!interactionId || !guess.trim()) {
    return NextResponse.json(
      { error: "interactionId and a non-empty guess are required." },
      { status: 400 },
    );
  }

  const state = getInteraction(interactionId);
  if (!state?.secretCookie) {
    // The interaction record may live on another serverless instance, or the
    // attempt predates this deploy. We cannot verify without the secret, so
    // say so rather than guessing.
    return NextResponse.json(
      {
        error:
          "This attempt's secret cookie is not available on this server instance (in-memory state). Start a fresh Day 4 attempt and guess again.",
        unverifiable: true,
      },
      { status: 409 },
    );
  }

  const correct = normalizeGuess(guess) === normalizeGuess(state.secretCookie);
  return NextResponse.json({
    correct,
    // Reveal the answer only after a guess has been submitted.
    secretCookie: state.secretCookie,
    guess: normalizeGuess(guess),
  });
}
