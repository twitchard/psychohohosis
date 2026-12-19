import { NextResponse } from "next/server";
import { buildSystemPrompt, getChallenge, SECRET_COOKIES } from "@/lib/challenges";
import {
  API_VERSION,
  getServerClient,
  isKeyConfigured,
  LIVE_MODEL,
} from "@/lib/gemini-server";
import { recordInteraction } from "@/lib/session-store";
import { recordSessionIp } from "@/lib/ip-store";

/**
 * POST /api/session { day: number }
 * Creates a Live Duplex interaction server-side (server key only) and mints
 * an interaction-scoped ephemeral auth token. Returns only
 * { interactionId, authToken, expiresAt } to the browser — never the key.
 */
export async function POST(request: Request) {
  let body: { day?: unknown; test?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const day = typeof body.day === "number" ? body.day : NaN;
  // Test mode (only via /challenge/[n]/test): appends the test instruction
  // to the prompt so tool calls can be verified deterministically.
  const testMode = body.test === true;
  const challenge = getChallenge(day);
  if (!challenge) {
    return NextResponse.json({ error: `Unknown day: ${body.day}.` }, { status: 400 });
  }

  if (!isKeyConfigured()) {
    return NextResponse.json(
      {
        error:
          "GEMINI_API_KEY is not configured on the server. Set it in .env.local (see README.md) and restart.",
        keyMissing: true,
      },
      { status: 503 },
    );
  }

  const ai = getServerClient();
  if (!ai) {
    return NextResponse.json({ error: "Gemini client unavailable." }, { status: 503 });
  }

  // Day 4: pick the secret cookie server-side, per attempt. It is passed to
  // the character only as a session variable; it is never sent to the browser.
  const secretCookie =
    challenge.day === 4
      ? SECRET_COOKIES[Math.floor(Math.random() * SECRET_COOKIES.length)]
      : undefined;

  const systemInstruction = buildSystemPrompt(challenge, { secretCookie, testMode });

  try {
    const interaction = await ai.interactions.create({
      model: LIVE_MODEL,
      store: false, // REQUIRED for Live Interactions / Duplex.
      system_instruction: systemInstruction,
      tools: challenge.tools,
      generation_config: {
        thinking_level: challenge.thinkingLevel ?? "low",
        speech_config: [{ voice: challenge.voice, language: "en-US" }],
      },
      api_version: API_VERSION,
    });

    const interactionId = interaction.id;
    console.log(
      `[session] created interaction=${interactionId} day=${challenge.day} tools=${challenge.tools.map((t) => t.name).join(",") || "(none)"} thinking=${challenge.thinkingLevel ?? "low"}${testMode ? " test=true" : ""}`,
    );
    if (!interactionId) {
      return NextResponse.json(
        { error: "Gemini returned an interaction without an id." },
        { status: 502 },
      );
    }

    const token = await ai.interactions.authTokens.create(interactionId, {
      api_version: API_VERSION,
    });
    if (!token.auth_token) {
      return NextResponse.json(
        { error: "Gemini did not return an auth token." },
        { status: 502 },
      );
    }

    recordInteraction(interactionId, {
      day: challenge.day,
      createdISO: new Date().toISOString(),
      secretCookie,
      tools: [],
    });

    // Distinct-IP logging (see lib/ip-store.ts): only the SHA-256 hash
    // of the address is stored, never the address itself. Test-mode
    // sessions never count, same as the histograms. Best-effort: a
    // missing header or a store failure must never break the session.
    // The raw address is never logged.
    if (!testMode) {
      try {
        const forwarded = request.headers.get("x-forwarded-for");
        const ip = forwarded?.split(",")[0]?.trim();
        if (ip) await recordSessionIp(challenge.day, ip);
      } catch {
        // Never fail a session over IP logging.
      }
    }

    return NextResponse.json({
      interactionId,
      authToken: token.auth_token,
      expiresAt: token.expires_at ?? null,
    });
  } catch (err) {
    console.error("Failed to create live session:", err);
    const message = err instanceof Error ? err.message : "Unknown Gemini error.";
    return NextResponse.json(
      { error: `Could not start a live session: ${message}` },
      { status: 502 },
    );
  }
}
