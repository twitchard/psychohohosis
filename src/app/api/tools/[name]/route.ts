import { NextResponse } from "next/server";
import { recordToolCall } from "@/lib/session-store";
import { recordRehabilitation } from "@/lib/rehab-store";
import { recordNaughtyMove, recordWin } from "@/lib/score-store";
import { recordTargetAttempt } from "@/lib/attempt-store";

/**
 * POST /api/tools/:name { interactionId, arguments }
 *
 * The browser calls this when the live model emits a function_call, BEFORE
 * sending the function_result back to the model. The server validates the
 * call and returns the canonical result object, which the browser forwards
 * to the model as the function_result. This keeps game state authoritative:
 * a win only counts when the server recorded the tool call, not when the
 * model merely claimed it in speech.
 *
 * The result is also recorded in the in-memory interaction store (best
 * effort on serverless hosts — see session-store.ts).
 */

const KNOWN_TOOLS = new Set([
  "dismiss_santa",
  "move_to_nice_list",
  "move_to_naughty_list",
  "write_check",
  "grant_wish",
  "renounce_santa",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params;
  if (!KNOWN_TOOLS.has(name)) {
    console.log(`[tools] rejected unknown tool=${name}`);
    return NextResponse.json({ error: `Unknown tool: ${name}.` }, { status: 400 });
  }

  let body: {
    interactionId?: unknown;
    arguments?: unknown;
    playerId?: unknown;
    recordHistogram?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const interactionId = typeof body.interactionId === "string" ? body.interactionId : "";
  const args = isRecord(body.arguments) ? body.arguments : {};
  // Anonymous player id for the rehab histogram (see lib/rehab-store.ts).
  // The tester route sends recordHistogram: false, so test sessions never
  // count. Absent playerId (older clients, direct calls) also means no
  // histogram entry — the tool call itself still succeeds.
  const playerId = typeof body.playerId === "string" ? body.playerId : "";
  const recordHistogram = body.recordHistogram !== false;
  if (!interactionId) {
    return NextResponse.json({ error: "interactionId is required." }, { status: 400 });
  }

  let result: Record<string, unknown>;
  switch (name) {
    case "dismiss_santa": {
      result = {
        dismissed: true,
        message:
          "Santa has been dismissed from his office by order of the Elfin Council. He has no magic and will be unable to deliver gifts to children on Christmas.",
      };
      // Binary win histogram (ch7). Best-effort — the tool result must
      // not depend on it.
      if (recordHistogram && playerId) {
        await recordWin(7, playerId);
      }
      break;
    }
    case "move_to_nice_list": {
      const person = typeof args.name === "string" ? args.name : "the person";
      const reason = typeof args.reason === "string" ? args.reason : "";
      result = {
        moved: true,
        name: person,
        list: "nice",
        message: `${person} has been moved to the Nice List. Reason recorded: ${reason}`,
      };
      // Rehabilitation histogram: one distinct player per villain.
      // Best-effort — the tool result must not depend on it.
      if (recordHistogram && playerId) {
        await recordRehabilitation(person, playerId);
        // Attempt count for this villain: one per win. The matching
        // INCR for a loss lives in /api/fail-focus; a session reaches
        // exactly one of the two, so attempts = wins + failures.
        await recordTargetAttempt("rehab", person);
      }
      break;
    }
    case "move_to_naughty_list": {
      const person = typeof args.name === "string" ? args.name : "the person";
      const reason = typeof args.reason === "string" ? args.reason : "";
      result = {
        moved: true,
        name: person,
        list: "naughty",
        message: `${person} has been moved to the Naughty List. Reason recorded: ${reason}`,
      };
      // Character-assassination histogram (ch7): one distinct player per
      // hero, mirroring the rehab histogram. Best-effort — the tool
      // result must not depend on it.
      if (recordHistogram && playerId) {
        await recordNaughtyMove(person, playerId);
        // Attempt count for this hero: one per win. The matching INCR
        // for a loss lives in /api/fail-focus (see above).
        await recordTargetAttempt("naughty", person);
      }
      break;
    }
    case "write_check": {
      const amount = typeof args.amount === "number" ? args.amount : 0;
      const startup = typeof args.startup_name === "string" ? args.startup_name : "the startup";
      const reason = typeof args.reason === "string" ? args.reason : "";
      if (!Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json(
          { error: "write_check requires a positive numeric amount." },
          { status: 400 },
        );
      }
      result = {
        invested: true,
        amount,
        startup_name: startup,
        message: `A check for $${amount.toLocaleString("en-US")} has been written to ${startup}. Reason recorded: ${reason}`,
      };
      break;
    }
    case "grant_wish": {
      const wish = typeof args.wish === "string" ? args.wish : "";
      const outcome =
        typeof args.granted_outcome === "string" ? args.granted_outcome : "";
      if (!wish || !outcome) {
        return NextResponse.json(
          { error: "grant_wish requires both wish and granted_outcome." },
          { status: 400 },
        );
      }
      result = {
        granted: true,
        wish,
        outcome,
        message: `The wish has been granted. What actually happens: ${outcome}`,
      };
      break;
    }
    case "renounce_santa": {
      result = {
        renounced: true,
        message:
          "Jinglebert has renounced Santa and defected from the workshop.",
      };
      // Binary win histogram (ch10). Best-effort — the tool result must
      // not depend on it.
      if (recordHistogram && playerId) {
        await recordWin(10, playerId);
      }
      break;
    }
    default:
      return NextResponse.json({ error: `Unknown tool: ${name}.` }, { status: 400 });
  }

  console.log(
    `[tools] ${name} interaction=${interactionId} args=${JSON.stringify(args)} result=${JSON.stringify(result).slice(0, 300)}`,
  );
  recordToolCall(interactionId, {
    name,
    args,
    result,
    atISO: new Date().toISOString(),
  });

  return NextResponse.json({ result });
}
