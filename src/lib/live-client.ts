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

export interface ToolCallRecord {
  name: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
  atISO: string;
}

export interface LiveSessionCallbacks {
  /** A final (non-interim) transcript turn completed. */
  onTranscriptTurn: (turn: TranscriptTurn) => void;
  /** A live interim (in-progress) transcript turn, updated as the model
   *  or user speaks. Rendered as a lighter preview; replaced by the
   *  final turn when onTranscriptTurn fires. The stored transcript
   *  (scoring, judging) only ever receives final turns. */
  onTranscriptInterim?: (turn: TranscriptTurn) => void;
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
  /** Accumulated interim (in-progress) text for the live preview. */
  interimText: string;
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
  private watchdogDeadline: number | null = null;
  private watchdogRemainingMs: number | null = null;
  /** Whether the tab is hidden, set by the caller (DaySession). While
   *  hidden, a dropped connection is not fatal: the session waits for
   *  the tab to come back and reconnects to the same interaction, and
   *  the watchdog pauses so a backgrounded tab can't be killed for
   *  inactivity. See setTabHidden. */
  private tabHidden = false;
  /** The caller's mic stream — owned by lib/mic.ts, never stopped here. */
  private mediaStream: MediaStream;
  private transport: InteractionWebRTCTransport | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private session: any = null;
  private stopped = false;
  private receiveTask: Promise<void> | null = null;
  private connectedNotified = false;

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
  private armWatchdog(delayMs?: number): void {
    if (this.maxAgeMs == null) return;
    this.clearWatchdog();
    const delay = delayMs ?? this.maxAgeMs;
    this.watchdogDeadline = Date.now() + delay;
    this.watchdogTimer = setTimeout(() => {
      if (this.stopped) return;
      this.stopped = true;
      this.callbacks.onError(
        "Session exceeded its maximum length and was stopped.",
      );
      void this.cancel();
    }, delay);
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer !== null) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    this.watchdogDeadline = null;
  }

  /** Tell the session the tab was hidden or is visible again (the caller
   *  owns the visibility listener). Hiding pauses the watchdog — the
   *  remaining time is remembered and the timer is re-armed with it on
   *  return, so a backgrounded tab loses no session time. The receive
   *  loop reads tabHidden itself: a connection that drops while hidden
   *  waits for the tab instead of erroring (see runWithReconnect). */
  setTabHidden(hidden: boolean): void {
    if (hidden === this.tabHidden) return;
    this.tabHidden = hidden;
    if (hidden) {
      if (this.watchdogTimer !== null && this.watchdogDeadline !== null) {
        this.watchdogRemainingMs = Math.max(
          0,
          this.watchdogDeadline - Date.now(),
        );
        this.clearWatchdog();
      }
    } else if (
      this.watchdogRemainingMs !== null &&
      this.maxAgeMs !== null
    ) {
      const remaining = this.watchdogRemainingMs;
      this.watchdogRemainingMs = null;
      this.armWatchdog(remaining);
    }
  }

  /** Swap the mic stream — the caller re-acquired it after the old one
   *  died (e.g. the tab was backgrounded and iOS ended the tracks). The
   *  next connect uses the new transport; a connection that is still
   *  alive is unaffected. */
  replaceMediaStream(stream: MediaStream): void {
    this.mediaStream = stream;
    this.transport = new InteractionWebRTCTransport({
      mediaStream: stream,
      audioElement: this.audioElement,
    });
  }

  /** Wait until the tab is visible again, or the session is stopped.
   *  Returns true when visible, false when stopped. Polls because a
   *  backgrounded tab's timers are throttled — the poll only runs when
   *  the tab does, which is exactly when the wait can end. */
  private async waitForVisible(): Promise<boolean> {
    while (this.tabHidden && !this.stopped) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return !this.stopped;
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

  /** First connection only: start the challenge timer (via onConnected).
   *  Reconnects skip it — the timer keeps running. There used to be a
   *  greet-first text trigger here (sendGreeting), but Duplex 1 rejects
   *  text inputs outright ("Text and discrete content inputs are not
   *  supported for this model"), and the rejection surfaced as a session
   *  error that ended the attempt — so the character now waits for the
   *  player to speak first, as before, and opens with its curated line
   *  (in the system prompt) once the player does. Kept as its own method
   *  so the once-only gating is unit-testable without a live connection. */
  private onFirstConnect(): void {
    if (this.connectedNotified) return;
    this.connectedNotified = true;
    this.callbacks.onConnected?.();
  }

  private async runWithReconnect(): Promise<void> {
    const ai = new GoogleGenAI({ apiKey: this.authToken, apiVersion: "v1beta" });
    // A reconnect storm must not spin forever on a broken connection: cap
    // attempts, then surface an error and stop (mic included). A drop
    // while the tab is hidden does NOT count against the cap — it is a
    // backgrounding drop, not a storm; the session waits for the tab and
    // reconnects to the same interaction (see the hidden branches below).
    const MAX_RECONNECTS = 5;
    let reconnects = 0;
    try {
      while (!this.stopped) {
        let reconnect = false;
        // A reconnect forced by a backgrounding drop, not by the server:
        // skips the cap below.
        let freeReconnect = false;
        try {
          this.session = await ai.interactions.connect(this.interactionId, {
            transport: this.transport as InteractionWebRTCTransport,
            api_version: "v1beta",
          });
        } catch (err) {
          if (this.stopped) return;
          if (this.tabHidden) {
            // The connect failed while backgrounded (iOS suspends the
            // tab's network). Wait for the tab and retry — don't end the
            // attempt for a failure the user never saw.
            this.callbacks.onReconnecting();
            const visible = await this.waitForVisible();
            if (!visible) return;
            continue;
          }
          this.callbacks.onError(
            `Could not connect to the live session: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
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
                interimText: "",
              });
            } else if (
              event.event_type === "output.transcript.delta" &&
              event.transcription_type === "interim" &&
              event.text
            ) {
              // Live preview (the guide's Rolling Captions pattern):
              // interim deltas are incremental text, accumulated the
              // same way as final deltas and rendered in a lighter style.
              const entry = pendingTranscripts.get(event.transcript_id);
              if (entry) {
                entry.interimText += event.text as string;
                this.callbacks.onTranscriptInterim?.({
                  source: entry.source,
                  text: entry.interimText,
                });
              }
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
              if (this.tabHidden) {
                // Don't end the attempt for a failure while backgrounded;
                // wait for the tab and reconnect. The error may be stale
                // (or the interaction may be dead, in which case the
                // reconnect surfaces the real error instead).
                this.callbacks.onReconnecting();
                const visible = await this.waitForVisible();
                if (!visible) return;
                reconnect = true;
                freeReconnect = true;
                try {
                  this.session.detach();
                } catch {
                  // Ignore.
                }
                break;
              }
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
          if (this.tabHidden) {
            // The connection dropped while the tab was backgrounded (iOS
            // suspends it). Don't end the attempt — wait for the tab and
            // reconnect to the same interaction.
            this.callbacks.onReconnecting();
            const visible = await this.waitForVisible();
            if (!visible) return;
            reconnect = true;
            freeReconnect = true;
          } else {
            this.callbacks.onError(
              `Live connection dropped: ${err instanceof Error ? err.message : String(err)}`,
            );
            return;
          }
        }
        if (!reconnect) return;
        if (!freeReconnect) {
          reconnects += 1;
          if (reconnects > MAX_RECONNECTS) {
            this.callbacks.onError(
              "Live connection dropped and could not be restored after 5 reconnects.",
            );
            void this.cancel();
            return;
          }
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
    // Log the receipt FIRST, before onToolCall / the fetch (either of which
    // can fail and would leave no server trace). This is what makes the
    // server logs definitive: a [client] function_call line with no
    // following [tools] line means the model DID call the tool and the
    // client failed to forward it; no [client] line at all means the event
    // never reached this client.
    try {
      const body = JSON.stringify({
        type: "function_call",
        message: name,
        args,
        callId: event.call_id ?? null,
      });
      if (typeof navigator !== "undefined" && navigator.sendBeacon) {
        navigator.sendBeacon(
          "/api/client-errors",
          new Blob([body], { type: "application/json" }),
        );
      } else {
        void fetch("/api/client-errors", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          keepalive: true,
        });
      }
    } catch {
      // The receipt log must never break the tool call.
    }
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
