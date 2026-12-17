// Server-side, in-memory per-interaction state.
//
// This is deliberately small: there is no database in this app. The map
// records what the server needs to stay authoritative about — the day-4
// secret cookie and the tool calls that changed game state — keyed by the
// Live interaction id. On a serverless host (e.g. Vercel) a module-level Map
// lives only as long as the function instance does, so the browser also keeps
// its own copy of tool results and the judge/guess routes treat a missing
// entry as "unknown, trust the client's transcript" rather than failing.
// Never put secrets (API keys) in here.

export interface ToolRecord {
  name: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
  atISO: string;
}

export interface InteractionState {
  day: number;
  createdISO: string;
  /** Day 4 only: the secret cookie picked for this attempt. */
  secretCookie?: string;
  tools: ToolRecord[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const globalStore = globalThis as any;
if (!globalStore.__twelveDaysInteractionStore) {
  globalStore.__twelveDaysInteractionStore = new Map<string, InteractionState>();
}

export const interactionStore: Map<string, InteractionState> =
  globalStore.__twelveDaysInteractionStore as Map<string, InteractionState>;

export function recordInteraction(
  interactionId: string,
  state: InteractionState,
): void {
  interactionStore.set(interactionId, state);
}

export function getInteraction(interactionId: string): InteractionState | undefined {
  return interactionStore.get(interactionId);
}

export function recordToolCall(
  interactionId: string,
  record: ToolRecord,
): void {
  const state = interactionStore.get(interactionId);
  if (state) {
    state.tools.push(record);
  } else {
    // Interaction was created on a different function instance; keep a
    // stub so the tool call is still recorded somewhere.
    interactionStore.set(interactionId, {
      day: 0,
      createdISO: new Date().toISOString(),
      tools: [record],
    });
  }
}
