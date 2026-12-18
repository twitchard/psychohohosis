// Browser-side Live Duplex client.
//
// Runs entirely in the browser with the ephemeral, interaction-scoped auth
// token minted by /api/session — the long-lived GEMINI_API_KEY never reaches
// the browser. Audio travels over WebRTC (RTP Opus); JSON events arrive on
// the "events" RTCDataChannel via the @google/genai SDK.
//
// Flow (per Google's Live Interactions docs, v1beta):
//   mic acquired by the caller first (lib/mic.ts — the timer must not
//   start while the browser's permission prompt is on screen) ->
//   GoogleGenAI({ apiKey: authToken, apiVersion: "v1beta" })
//   -> ai.interactions.connect(id, { transport: new
//      InteractionWebRTCTransport({ mediaStream, audioElement }) })
//   -> for await (event of session.receive()) { ... }
// Duplex has no mid-session text input turns and no output.interrupted
// event; idle Duplex sessions terminate after 60s, so callers must always
// complete() the session when the timer ends.
//
// The microphone stream is passed in and owned by the caller (lib/mic.ts):
// this class never calls getUserMedia and never stops the mic tracks, so
// the stream survives across challenges in one visit. Releasing it is the
// caller's job (pagehide).

import { GoogleGenAI, InteractionWebRTCTransport } from "@google/genai";
import type { TranscriptTurn } from "./scoring";

/** The one-line text trigger that makes the character speak first.
 *  Duplex only generates in response to input: with no user audio yet,
 *  the model would otherwise stay silent until the player speaks. The
 *  system prompt already tells the character to greet first (see
 *  buildSystemPrompt in lib/challenges.ts); this text turn is the input
 *  that lets it do so. Sent once, on first connect only — reconnects keep
 *  the existing conversation going. The SDK's session.send(string) sends
 *  it as an { event_type: "input", content: [{ type: "text", text }] }
 *  event (verified in node_modules/@google/genai/dist/index.mjs). */
export const GREETING_TRIGGER =
  "Please greet me in character to start our conversation.";

export interface ToolCallRecord {
  name: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
  atISO: string;
}

export interface LiveSessionCallbacks {
  /** A final (non-interim) transcript turn completed. */
  onTranscriptTurn: (turn: TranscriptTurn) => void;
  /** The model invoked a tool; the server is being asked to execute it. */
  onToolCall: (call: { name: string; args: Record<string, unknown> }) => void;
  /** The server executed the tool and the result was sent to the model. */
  onToolResult: (call: ToolCallRecord) => void;
  onStatus: (status: string) => void;
  onError: (message: string) => void;
  /** Server asked for a reconnect; the client handles it automatically. */
  onReconnecting: () => void;
  /** The interaction completed on the server. */
  onCompleted: () => void;
  /** Fired once, when the WebRTC connection is first established. The
   *  caller starts the challenge countdown here — not before — so no
   *  challenge time is lost to the permission prompt or the handshake. */
  onConnected?: () => void;
}

interface PendingTranscript {
  source: "user" | "model";
  parts: string[];
}

export interface LiveSessionOptions {
  /** Wall-clock backstop: force-stop the session if it is still alive
   *  after this many ms (challenge duration + grace). The React countdown
   *  should always end the session first; this only fires if it didn't. */
  maxAgeMs?: number;
  /** Anonymous player id for the rehab histogram (see lib/history.ts
   *  getPlayerId). Sent with tool calls so the server can record
   *  rehabilitations per distinct player. */
  playerId?: string;
  /** False in the tester view: test sessions must never count in the
   *  histogram. Defaults to true. */
  recordHistogram?: boolean;
  /** Pre-acquired microphone stream (see lib/mic.ts). The caller owns
   *  it: this class never calls getUserMedia and never stops its tracks. */
  mediaStream: MediaStream;
}

export class LiveSession {
  private interactionId: string;
  private authToken: string;
  private audioElement: HTMLAudioElement;
  private callbacks: LiveSessionCallbacks;
  private maxAgeMs: number | null;
  private playerId: string;
  private recordHistogram: boolean;
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  /** The caller's mic stream — owned by lib/mic.ts, never stopped here. */
  private mediaStream: MediaStream;
  private transport: InteractionWebRTCTransport | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private session: any = null;
  private stopped = false;
  private receiveTask: Promise<void> | null = null;
  private connectedNotified = false;
  /** The greet-first trigger has been sent (once, first connect only). */
  private greetingSent = false;

  constructor(
    interactionId: string,
    authToken: string,
    audioElement: HTMLAudioElement,
    callbacks: LiveSessionCallbacks,
    options: LiveSessionOptions,
  ) {
    this.interactionId = interactionId;
    this.authToken = authToken;
    this.audioElement = audioElement;
    this.callbacks = callbacks;
    this.maxAgeMs = options.maxAgeMs ?? null;
    this.playerId = options.playerId ?? "";
    this.recordHistogram = options.recordHistogram ?? true;
    this.mediaStream = options.mediaStream;
  }

  async start(): Promise<void> {
    pendingTranscripts.clear();
    // The mic is acquired by the caller before start() — the permission
    // prompt must never eat challenge time, and /api/session must not be
    // called until the mic is granted. A missing stream is a caller bug.
    if (!this.mediaStream) {
      throw new Error(
        "LiveSession needs a microphone stream — acquire the mic before starting.",
      );
    }
    this.transport = new InteractionWebRTCTransport({
      mediaStream: this.mediaStream,
      audioElement: this.audioElement,
    });
    this.receiveTask = this.runWithReconnect();
    this.armWatchdog();
    await this.receiveTask;
    this.clearWatchdog();
  }

  /** Wall-clock backstop: if the session is still alive past maxAgeMs, the
   *  React countdown somehow didn't end it — force-stop and report it so
   *  the UI ends the attempt instead of hanging (and billing) forever. */
  private armWatchdog(): void {
    if (this.maxAgeMs == null) return;
    this.clearWatchdog();
    this.watchdogTimer = setTimeout(() => {
      if (this.stopped) return;
      this.stopped = true;
      this.callbacks.onError(
        "Session exceeded its maximum length and was stopped.",
      );
      void this.cancel();
    }, this.maxAgeMs);
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer !== null) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  /** Mute/unmute the microphone without renegotiating WebRTC. */
  setMuted(muted: boolean): void {
    try {
      this.session?.transport?.setAudioEnabled(!muted);
    } catch {
      // Transport not ready yet; ignore.
    }
    try {
      this.transport?.setAudioEnabled(!muted);
    } catch {
      // Ignore.
    }
  }

  /** End the session cleanly: complete server-side, then release the mic. */
  async complete(): Promise<void> {
    this.stopped = true;
    try {
      await this.session?.complete();
    } catch {
      // Session may already be gone; fall through to cleanup.
    }
    // Give the receive loop a moment to drain the interaction.completed
    // event, then force local cleanup.
    await Promise.race([
      this.receiveTask ?? Promise.resolve(),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
    this.cleanupLocal();
  }

  /** Abort immediately (used when the user ends early and we still want the
   *  transcript we already have — complete() is preferred; cancel is the
   *  fallback when complete() hangs). */
  async cancel(): Promise<void> {
    this.stopped = true;
    try {
      await this.session?.cancel();
    } catch {
      // Ignore.
    }
    this.cleanupLocal();
  }

  private cleanupLocal(): void {
    this.clearWatchdog();
    try {
      this.session?.detach();
    } catch {
      // Ignore.
    }
    // The mic tracks are NOT stopped here: the stream belongs to
    // lib/mic.ts and is held across challenges in one visit. The caller
    // releases it on pagehide.
  }

  /** First connection only: start the challenge timer (via onConnected)
   *  and make the character speak first (via sendGreeting). Reconnects
   *  skip both — the timer keeps running and the conversation already
   *  started. Kept as its own method so the once-only gating is
   *  unit-testable without a live connection. */
  private onFirstConnect(): void {
    if (this.connectedNotified) return;
    this.connectedNotified = true;
    this.callbacks.onConnected?.();
    void this.sendGreeting();
  }

  /** Send the greet-first text trigger (GREETING_TRIGGER). A failed
   *  greeting must not kill the session — the player can still speak
   *  first and the model will respond as before. */
  private async sendGreeting(): Promise<void> {
    if (this.greetingSent || !this.session) return;
    this.greetingSent = true;
    try {
      await this.session.send(GREETING_TRIGGER);
    } catch {
      // Ignore: the session is usable without the greeting.
    }
  }

  private async runWithReconnect(): Promise<void> {
    const ai = new GoogleGenAI({ apiKey: this.authToken, apiVersion: "v1beta" });
    // A reconnect storm must not spin forever on a broken connection: cap
    // attempts, then surface an error and stop (mic included).
    const MAX_RECONNECTS = 5;
    let reconnects = 0;
    try {
      while (!this.stopped) {
        let reconnect = false;
        this.session = await ai.interactions.connect(this.interactionId, {
          transport: this.transport as InteractionWebRTCTransport,
          api_version: "v1beta",
        });
        // First connection only — reconnects must not restart the
        // challenge timer, which keeps running while reconnecting, and
        // must not re-greet (the conversation already started).
        this.onFirstConnect();
        try {
          for await (const event of this.session.receive()) {
            if (this.stopped && event.event_type !== "interaction.completed") {
              // Still drain until the server confirms completion.
            }
            if (event.event_type === "output.transcript.start") {
              pendingTranscripts.set(event.transcript_id, {
                source: (event.source ?? "model") as "user" | "model",
                parts: [],
              });
            } else if (
              event.event_type === "output.transcript.delta" &&
              event.transcription_type !== "interim" &&
              event.text
            ) {
              pendingTranscripts
                .get(event.transcript_id)
                ?.parts.push(event.text as string);
            } else if (event.event_type === "output.transcript.stop") {
              const entry = pendingTranscripts.get(event.transcript_id);
              pendingTranscripts.delete(event.transcript_id);
              if (entry) {
                const text = entry.parts.join("").trim();
                if (text) {
                  this.callbacks.onTranscriptTurn({ source: entry.source, text });
                }
              }
            } else if (event.event_type === "function_call") {
              await this.handleFunctionCall(event);
            } else if (event.event_type === "interaction.requires_reconnection") {
              reconnect = true;
              this.callbacks.onReconnecting();
              try {
                this.session.detach();
              } catch {
                // Ignore.
              }
              break;
            } else if (event.event_type === "interaction.status_update") {
              this.callbacks.onStatus(String(event.status ?? "unknown"));
            } else if (event.event_type === "interaction.completed") {
              this.callbacks.onCompleted();
              return;
            } else if (event.event_type === "error") {
              const detail =
                typeof event.error === "string"
                  ? event.error
                  : JSON.stringify(event.error ?? "unknown error");
              this.callbacks.onError(`Live session error: ${detail}`);
              return;
            }
          }
        } catch (err) {
          if (this.stopped) return;
          this.callbacks.onError(
            `Live connection dropped: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
        if (!reconnect) return;
        reconnects += 1;
        if (reconnects > MAX_RECONNECTS) {
          this.callbacks.onError(
            "Live connection dropped and could not be restored after 5 reconnects.",
          );
          void this.cancel();
          return;
        }
        // Loop: reconnect to the same interaction id with the same transport
        // (media tracks stay alive across reconnects).
      }
    } catch (err) {
      if (!this.stopped) {
        this.callbacks.onError(
          `Could not connect to the live session: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  /**
   * Execute a function_call: record it server-side first (authoritative
   * game state), then send the result back to the model. Tool calls run
   * async in parallel with the voice model, so keep this fast — the server
   * route does no Gemini calls, just validation + recording.
   */
  private async handleFunctionCall(event: {
    call_id?: string;
    name?: string;
    arguments?: Record<string, unknown>;
  }): Promise<void> {
    const name = event.name ?? "unknown";
    const args = event.arguments ?? {};
    this.callbacks.onToolCall({ name, args });
    let result: Record<string, unknown>;
    let isError = false;
    try {
      const res = await fetch(
        `/api/tools/${encodeURIComponent(name)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            interactionId: this.interactionId,
            arguments: args,
            playerId: this.playerId,
            recordHistogram: this.recordHistogram,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        isError = true;
        result = { error: data.error ?? `Tool ${name} failed.` };
      } else {
        result = (data.result ?? {}) as Record<string, unknown>;
      }
    } catch (err) {
      isError = true;
      result = {
        error: `Tool ${name} could not be recorded: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    const record: ToolCallRecord = {
      name,
      args,
      result,
      atISO: new Date().toISOString(),
    };
    this.callbacks.onToolResult(record);
    try {
      await this.session?.send({
        event_type: "function_result",
        call_id: event.call_id,
        name,
        is_error: isError,
        result,
      });
    } catch {
      // If the send fails the session is likely gone; the result is still
      // recorded server-side and shown in the UI.
    }
  }
}

// Transcript turns in flight, keyed by transcript_id. Module-level because a
// reconnect creates a new session object but transcript ids persist.
const pendingTranscripts = new Map<string, PendingTranscript>();
