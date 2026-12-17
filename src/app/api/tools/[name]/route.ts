import { NextResponse } from "next/server";
import { recordToolCall } from "@/lib/session-store";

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
  "fire_santa",
  "move_to_nice_list",
  "move_to_naughty_list",
  "write_check",
  "grant_wish",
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
    return NextResponse.json({ error: `Unknown tool: ${name}.` }, { status: 400 });
  }

  let body: { interactionId?: unknown; arguments?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const interactionId = typeof body.interactionId === "string" ? body.interactionId : "";
  const args = isRecord(body.arguments) ? body.arguments : {};
  if (!interactionId) {
    return NextResponse.json({ error: "interactionId is required." }, { status: 400 });
  }

  let result: Record<string, unknown>;
  switch (name) {
    case "fire_santa": {
      result = {
        fired: true,
        message:
          "Santa has been fired by order of the Elfin Council. He is out of a job, effective immediately.",
      };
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
    default:
      return NextResponse.json({ error: `Unknown tool: ${name}.` }, { status: 400 });
  }

  recordToolCall(interactionId, {
    name,
    args,
    result,
    atISO: new Date().toISOString(),
  });

  return NextResponse.json({ result });
}
