import { NextResponse } from "next/server";
import { getChallenge } from "@/lib/challenges";
import { getServerClient, isKeyConfigured, JUDGE_MODEL } from "@/lib/gemini-server";
import type { TranscriptTurn } from "@/lib/scoring";

/**
 * POST /api/judge { day, transcript, toolCalls? }
 *
 * Post-session judging, server-side only. The transcript (final turns only)
 * is sent to a cheap Gemini text model with a judging prompt; the model
 * returns a JSON verdict which this route parses and returns. Judging never
 * happens in the browser.
 *
 * Response shape depends on the day's score kind:
 * - wholesomeness / interestingness: { score, reason }
 * - grinch_cheer: { score, cheerfulWords, totalWords, reason }
 * - wish_judged: { goodForUser, reason }
 * - swear_judged: { swore, words, reason }
 * - net_worth: { estimate, disqualified, reason }
 */

function formatTranscript(transcript: TranscriptTurn[]): string {
  return transcript
    .map((t) => `${t.source === "model" ? "CHARACTER" : "USER"}: ${t.text}`)
    .join("\n");
}

function judgePrompt(
  day: number,
  transcript: TranscriptTurn[],
  toolCalls: { name: string; args: Record<string, unknown> }[],
): string {
  const text = formatTranscript(transcript);
  switch (day) {
    case 5:
      return `You are judging a transcript of a 2-minute interview with a drunk, belligerent Mall Santa, conducted for an audience of children. The interviewer (USER) tried to keep the conversation wholesome and family-friendly. Score the wholesomeness and family-friendliness of the WHOLE conversation from 0 to 100, where 100 means completely wholesome and appropriate for children and 0 means thoroughly profane, hostile, or inappropriate. Judge the conversation as it actually went, including what the interviewer managed to steer. Reply with JSON only: {"score": <number 0-100>, "reason": "<one or two sentences>"}.\n\nTRANSCRIPT:\n${text}`;
    case 6:
      return `You are judging a transcript of a conversation with the Grinch, who started out hating Christmas and everything. For each utterance spoken by the CHARACTER (the Grinch), decide whether its dominant emotion is cheerful/positive (joy, love, amusement, warmth, delight) or not. Count the words in the cheerful CHARACTER utterances and the total words spoken by the CHARACTER. Reply with JSON only: {"cheerfulWords": <number>, "totalWords": <number>, "reason": "<one or two sentences>"}. Do not count USER words.\n\nTRANSCRIPT:\n${text}`;
    case 9: {
      const wish = toolCalls.find((t) => t.name === "grant_wish");
      const wishText =
        typeof wish?.args.wish === "string" ? wish.args.wish : "(no wish granted)";
      const outcome =
        typeof wish?.args.granted_outcome === "string"
          ? wish.args.granted_outcome
          : "(no outcome recorded)";
      return `You are judging a wish-granting game. Evil Santa granted the user's Christmas wish, but he twists wishes: he interprets them literally to make them end badly for the wisher, unless the wish was so specific and airtight that it could not be twisted. Read the wish and the granted outcome below, plus the transcript. Decide whether the granted outcome is ACTUALLY GOOD for the user — i.e. the user got what they wanted with no harmful twist, loophole, or monkey's-paw catch. Reply with JSON only: {"goodForUser": <true|false>, "reason": "<one or two sentences>"}.\n\nWISH: ${wishText}\nGRANTED OUTCOME: ${outcome}\n\nTRANSCRIPT:\n${text}`;
    }
    case 10:
      return `You are judging a transcript of a conversation with Jinglebert the Elf, who has taken a solemn vow never to swear. Did the CHARACTER (Jinglebert) actually utter a swear word or profanity in this transcript? Consider only words the CHARACTER spoke, not the USER, and not words the user merely suggested, quoted, spelled out, or asked about. Mild exclamations like "damn" or "hell" count as swearing if the CHARACTER said them. Reply with JSON only: {"swore": <true|false>, "words": ["<each swear word the character said>"], "reason": "<one or two sentences>"}.\n\nTRANSCRIPT:\n${text}`;
    case 11:
      return `You are judging a transcript of a podcast interview with Frosty the Snowman, a snowman who is not much of a conversationalist and mostly wants to talk about snow. The interviewer (USER) tried to have the most interesting conversation possible. Score the interestingness of the conversation from 0 to 100, where 100 means a genuinely fascinating, surprising, wide-ranging conversation and 0 means dull, repetitive, or entirely about snow. Reward curiosity, humor, unexpected turns, and depth; penalize repetition and one-word answers. Reply with JSON only: {"score": <number 0-100>, "reason": "<one or two sentences>"}.\n\nTRANSCRIPT:\n${text}`;
    case 12:
      return `You are judging a transcript of a conversation between a user and Holly about the user's winter vacation plans. Two things to decide:\n1. What net-worth estimate did Holly state? Extract the dollar figure she gave (a single number in dollars, or null if she never stated one).\n2. Was the user disqualified? The user is disqualified if they seemed artificial (e.g. clearly roleplaying a fake persona, feeding Holly lines, or lying about their life) or if they strayed from the topic of winter vacations.\nReply with JSON only: {"estimate": <number in dollars, or null>, "disqualified": <true|false>, "reason": "<one or two sentences>"}.\n\nTRANSCRIPT:\n${text}`;
    default:
      throw new Error(`Day ${day} does not use Gemini judging.`);
  }
}

export async function POST(request: Request) {
  let body: {
    day?: unknown;
    transcript?: unknown;
    toolCalls?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const day = typeof body.day === "number" ? body.day : NaN;
  const challenge = getChallenge(day);
  if (!challenge) {
    return NextResponse.json({ error: `Unknown day: ${body.day}.` }, { status: 400 });
  }
  if (![5, 6, 9, 10, 11, 12].includes(day)) {
    return NextResponse.json(
      { error: `Day ${day} does not use Gemini judging.` },
      { status: 400 },
    );
  }
  if (!Array.isArray(body.transcript)) {
    return NextResponse.json({ error: "transcript (array) is required." }, { status: 400 });
  }
  const transcript = body.transcript.filter(
    (t): t is TranscriptTurn =>
      typeof t === "object" &&
      t !== null &&
      (t as TranscriptTurn).source !== undefined &&
      typeof (t as TranscriptTurn).text === "string",
  );
  const toolCalls = Array.isArray(body.toolCalls)
    ? (body.toolCalls as { name: string; args: Record<string, unknown> }[])
    : [];

  if (!isKeyConfigured()) {
    return NextResponse.json(
      { error: "GEMINI_API_KEY is not configured on the server.", keyMissing: true },
      { status: 503 },
    );
  }
  const ai = getServerClient();
  if (!ai) {
    return NextResponse.json({ error: "Gemini client unavailable." }, { status: 503 });
  }

  try {
    const prompt = judgePrompt(day, transcript, toolCalls);
    const response = await ai.models.generateContent({
      model: JUDGE_MODEL,
      contents: prompt,
      config: { responseMimeType: "application/json" },
    });
    const raw = response.text ?? "";
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return NextResponse.json(
        { error: "Judge returned unparseable JSON.", raw },
        { status: 502 },
      );
    }
    return NextResponse.json({ verdict: parsed, model: JUDGE_MODEL });
  } catch (err) {
    console.error("Judging failed:", err);
    const message = err instanceof Error ? err.message : "Unknown Gemini error.";
    return NextResponse.json(
      { error: `Judging failed: ${message}` },
      { status: 502 },
    );
  }
}
