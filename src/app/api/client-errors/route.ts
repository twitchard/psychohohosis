import { NextResponse } from "next/server";

// POST /api/client-errors { type, message, stack?, source?, lineno?, colno?, url?, userAgent? }
//
// Receives client-side JavaScript errors from the browser (see
// ClientErrorReporter) and logs them to stdout, so they show up in
// Vercel's Runtime Logs. This exists because the app is mostly tested on
// mobile Safari, where there are no dev tools: a JS error in the browser
// would otherwise be invisible. Best-effort by design — it always returns
// 200 and never throws, so a failing reporter can never break the game.
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: {
    type?: unknown;
    message?: unknown;
    stack?: unknown;
    source?: unknown;
    lineno?: unknown;
    colno?: unknown;
    url?: unknown;
    userAgent?: unknown;
    args?: unknown;
    callId?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ received: false }, { status: 200 });
  }

  const type = typeof body.type === "string" ? body.type : "error";
  const message =
    typeof body.message === "string" ? body.message : "(no message)";

  // function_call receipts (sent by live-client the moment the event
  // arrives) are not errors — log them as plain client events.
  if (type === "function_call") {
    const args =
      body.args !== undefined ? JSON.stringify(body.args) : "";
    const callId =
      typeof body.callId === "string" ? body.callId : "";
    console.log(
      `[client] function_call ${message}${args ? ` args=${args}` : ""}${callId ? ` call_id=${callId}` : ""}`,
    );
    return NextResponse.json({ received: true }, { status: 200 });
  }

  const stack =
    typeof body.stack === "string"
      ? body.stack.split("\n").slice(0, 6).join(" | ")
      : "";
  const at =
    typeof body.source === "string" && body.source
      ? `${body.source}:${typeof body.lineno === "number" ? body.lineno : "?"}:${typeof body.colno === "number" ? body.colno : "?"}`
      : "";
  const url = typeof body.url === "string" ? body.url : "";

  console.log(
    `[client-error] ${type} ${message}${at ? ` @ ${at}` : ""}${url ? ` | page ${url}` : ""}${stack ? ` | ${stack}` : ""}`,
  );
  return NextResponse.json({ received: true }, { status: 200 });
}
