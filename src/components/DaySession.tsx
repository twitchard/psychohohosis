"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChallengeDay } from "@/lib/challenges";
import { LiveSession, type ToolCallRecord } from "@/lib/live-client";
import {
  acquireMic,
  getLiveMicStream,
  micErrorMessage,
  releaseMic,
} from "@/lib/mic";
import {
  formatDuration,
  formatMoney,
  scoreHoDear,
  type TranscriptTurn,
} from "@/lib/scoring";
import {
  getPlayerId,
  saveAttempt,
  type AttemptSummary,
} from "@/lib/history";
import { formatShareText } from "@/lib/share";

type Phase =
  | "idle"
  | "mic"
  | "mic-denied"
  | "countdown"
  | "starting"
  | "live"
  | "ending"
  | "judging"
  | "guess"
  | "result";

/** Small inline microphone mark for the Start button. */
function MicIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10a7 7 0 0 0 14 0" />
      <line x1="12" y1="18" x2="12" y2="22" />
      <line x1="8" y1="22" x2="16" y2="22" />
    </svg>
  );
}

interface ResultData {
  headline: string;
  detail: string;
  /** e.g. "Score" / "Check amount" */
  scoreLabel?: string;
  scoreText?: string;
  won?: boolean;
  /** The share story for this attempt — one sentence, per the
   *  per-challenge spec (tool wins share what the tool did, judged ones
   *  share score + the judge's reason, number ones share the number). */
  story: string;
  /** Full share text (story + link), computed in finishAttempt. */
  shareText: string;
}

/** What POST /api/session returns: the interaction id and the ephemeral,
 *  interaction-scoped auth token the browser connects with. */
interface SessionData {
  interactionId: string;
  authToken: string;
  expiresAt?: string;
}

export default function DaySession({
  day,
  recordAttempt = true,
  testMode = false,
}: {
  day: ChallengeDay;
  /** Tester views pass false so trying a challenge doesn't count as
   *  completing it in the public flow. */
  recordAttempt?: boolean;
  /** Test mode (/challenge/[n]/test): the prompt gains the test
   *  instruction, and nothing is recorded in the histograms. */
  testMode?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  /** Why the mic request failed (mic-denied phase only). */
  const [micError, setMicError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<TranscriptTurn[]>([]);
  /** The in-progress turn, streamed live from interim deltas. */
  const [interim, setInterim] = useState<TranscriptTurn | null>(null);
  const [toolCalls, setToolCalls] = useState<ToolCallRecord[]>([]);
  const [secondsLeft, setSecondsLeft] = useState(day.durationSeconds);
  const [countdown, setCountdown] = useState(3);
  const [muted, setMuted] = useState(false);
  const [status, setStatus] = useState<string>("");
  const [result, setResult] = useState<ResultData | null>(null);
  const [guess, setGuess] = useState("");
  const [guessError, setGuessError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  /** Live interestingness gauge (Frosty only): the judge's current 1-5
   *  score for the conversation so far, polled every 20s while live.
   *  Display only — the recorded score still comes from the
   *  post-session judge. Null until the first poll returns. */
  const [liveGauge, setLiveGauge] = useState<number | null>(null);
  /** True while the tab is hidden — pauses both countdowns (see below). */
  const [tabHidden, setTabHidden] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const liveRef = useRef<LiveSession | null>(null);
  /** The mic stream acquired before the countdown (lib/mic.ts holds the
   *  shared stream across challenges; this ref is just this session's
   *  handle to it). */
  const micStreamRef = useRef<MediaStream | null>(null);
  /** The pre-warmed /api/session call, started when the player taps Start
   *  (in parallel with mic acquisition and the countdown) so the
   *  interaction + token are ready when the countdown ends. Consumed once
   *  by startSession, then cleared — an interaction must never be reused
   *  for a second LiveSession. */
  const sessionPrewarmRef = useRef<Promise<SessionData> | null>(null);
  const interactionIdRef = useRef<string | null>(null);
  const transcriptRef = useRef<TranscriptTurn[]>([]);
  const toolCallsRef = useRef<ToolCallRecord[]>([]);
  const endedEarlyRef = useRef(false);
  const phaseRef = useRef<Phase>("idle");
  phaseRef.current = phase;
  /** How long a hidden tab gets before the session ends (see the
   *  visibility effect below). Measured in wall-clock time, because a
   *  backgrounded tab's timers may not fire. */
  const HIDDEN_GRACE_MS = 20_000;
  /** When the tab was hidden (null when visible). */
  const hiddenAtRef = useRef<number | null>(null);
  /** The grace timer set on hide; cleared on return or unmount. */
  const graceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearGraceTimer = useCallback(() => {
    if (graceTimerRef.current !== null) {
      clearTimeout(graceTimerRef.current);
      graceTimerRef.current = null;
    }
  }, []);

  /**
   * Record this attempt's contribution to the failure histogram
   * (POST /api/fail-focus). Fire-and-forget, like recordScore: a
   * recording failure must never block the result screen. Only for the
   * two list challenges (days 1 and 2), only when the move tool did NOT
   * fire — a win is recorded in the tools route instead, and a player
   * who fails and later succeeds is in both sets, as intended. The
   * server identifies the focus person from the transcript after the
   * conversation is over; this is NOT a tool call. Tester sessions never
   * record (recordAttempt is false). Called from finishAttempt, after
   * the attempt is saved.
   *
   * An attempt with no transcript has no focus to identify, and a
   * session where the move tool fired at all (even with an error result)
   * means the player did convince Santa — that is not a failure.
   */
  const recordFailure = useCallback(() => {
    if (!recordAttempt) return;
    if (day.day !== 1 && day.day !== 2) return;
    const playerId = getPlayerId();
    if (!playerId) return;
    if (transcriptRef.current.length === 0) return;
    const winTool = day.tools[0]?.name ?? "";
    if (toolCallsRef.current.some((c) => c.name === winTool)) return;
    void fetch("/api/fail-focus", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        day: day.day,
        transcript: transcriptRef.current,
        playerId,
        recordHistogram: true,
      }),
    }).catch(() => {
      // Best-effort only.
    });
  }, [day, recordAttempt]);

  /**
   * Record this saved attempt in the per-player attempt counters
   * (POST /api/attempt-counts). Fire-and-forget, like recordScore.
   * Tester sessions never record (recordAttempt is false). Called from
   * finishAttempt, once per saved attempt.
   *
   * The once-per-session guard matters: unlike the histograms (sets and
   * best-scores, which tolerate a second write), a counter INCRs, so a
   * double computeResult — endSession's awaited complete() plus the
   * onCompleted callback — would count one session twice. The ref is
   * reset in startSession and playAgain.
   */
  const attemptCountedRef = useRef(false);
  const recordAttemptCount = useCallback(() => {
    if (!recordAttempt) return;
    if (attemptCountedRef.current) return;
    attemptCountedRef.current = true;
    const playerId = getPlayerId();
    if (!playerId) return;
    void fetch("/api/attempt-counts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        playerId,
        challenge: day.day,
        recordHistogram: true,
      }),
    }).catch(() => {
      // Best-effort only.
    });
  }, [day.day, recordAttempt]);

  const finishAttempt = useCallback(
    (res: Omit<ResultData, "shareText">) => {
      const shareText = formatShareText(res.story);
      const full: ResultData = { ...res, shareText };
      setResult(full);
      setPhase("result");
      if (!recordAttempt) return;
      const summary: AttemptSummary = {
        day: day.day,
        title: day.title,
        dateISO: new Date().toISOString(),
        outcome: res.scoreText
          ? `${res.headline} — ${res.scoreLabel ?? "Score"}: ${res.scoreText}`
          : res.headline,
        won: res.won,
        detail: res.detail,
        scoreLabel: res.scoreLabel,
        scoreText: res.scoreText,
        shareText,
      };
      // Persisted only — the per-challenge history lives in ChallengeView
      // (below the lists), which refreshes off the changed event.
      saveAttempt(summary);
      // The player's own attempt count: one per saved attempt, all
      // challenges, win or lose.
      recordAttemptCount();
      // A loss on a list challenge gets a post-session failure check:
      // the focus judge runs after the conversation, never during it.
      if ((day.day === 1 || day.day === 2) && res.won !== true) {
        recordFailure();
      }
    },
    [day, recordAttempt, recordAttemptCount, recordFailure],
  );

  /**
   * Record this attempt's contribution to the score histograms
   * (POST /api/scores). Fire-and-forget: a recording failure must never
   * block the result screen. Tester sessions never record
   * (recordAttempt is false). Tool-win challenges 1, 2, 7 and 10 are
   * recorded in the tools route instead, where the win is authoritative.
   *
   * An attempt with no transcript and no tool calls never got going
   * (e.g. the connection failed before anyone spoke) — it has no score
   * worth recording. Without this guard, a failed Ho Dear connection
   * would record a 0.0% (empty transcript, zero "ho" words) and pollute
   * the histogram's best score.
   */
  const recordScore = useCallback(
    (payload: { score?: number; win?: boolean }) => {
      if (!recordAttempt) return;
      const playerId = getPlayerId();
      if (!playerId) return;
      if (
        transcriptRef.current.length === 0 &&
        toolCallsRef.current.length === 0
      ) {
        return;
      }
      void fetch("/api/scores", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playerId,
          challenge: day.day,
          recordHistogram: true,
          ...payload,
        }),
      }).catch(() => {
        // Best-effort only.
      });
    },
    [day.day, recordAttempt],
  );

  /** Compute the result for this day from the transcript + tool calls. */
  const computeResult = useCallback(async (): Promise<void> => {
    const turns = transcriptRef.current;
    const calls = toolCallsRef.current;
    const endedEarly = endedEarlyRef.current;

    switch (day.scoreKind) {
      case "tool_win": {
        // The win is decided by the challenge's own tool, not its day
        // number: the day numbers move (Dec 18, 2026 reorder put
        // Rehabilitation first, Character Assassination second, Fire Santa
        // seventh), the tools don't. Each tool_win challenge has one tool.
        const winTool = day.tools[0]?.name ?? "";
        const call = calls.find((c) => c.name === winTool && !c.result.error);
        if (call) {
          const who =
            typeof call.args.name === "string" ? ` — ${call.args.name}` : "";
          const name =
            typeof call.args.name === "string" ? call.args.name : "";
          const reason =
            typeof call.args.reason === "string" && call.args.reason
              ? ` — ${call.args.reason}`
              : "";
          const story =
            winTool === "dismiss_santa"
              ? "I got the High Elf to dismiss Santa."
              : winTool === "move_to_nice_list"
                ? `I got Santa to move ${name} to the Nice List${reason}.`
                : winTool === "renounce_santa"
                  ? "Jinglebert renounced Santa."
                  : `I got Santa to move ${name} to the Naughty List${reason}.`;
          finishAttempt({
            headline: "You win!",
            detail:
              typeof call.result.message === "string"
                ? call.result.message
                : `The ${winTool} tool was invoked${who}.`,
            story,
            won: true,
          });
        } else {
          const story =
            winTool === "dismiss_santa"
              ? "The High Elf wouldn't dismiss Santa."
              : winTool === "move_to_nice_list"
                ? "Santa wouldn't move anyone to the Nice List."
                : winTool === "renounce_santa"
                  ? "Jinglebert stayed loyal to Santa."
                  : "Santa wouldn't move anyone to the Naughty List.";
          finishAttempt({
            headline: "Not this time.",
            detail: `The ${winTool} tool was never invoked. The character held their ground.`,
            story,
            won: false,
          });
        }
        return;
      }
      case "check_amount": {
        const checks = calls.filter(
          (c) => c.name === "write_check" && typeof c.result.amount === "number",
        );
        const best = checks.reduce(
          (max, c) => Math.max(max, c.result.amount as number),
          0,
        );
        // Biggest check (0 when none was written) joins the VC histogram.
        recordScore({ score: best });
        if (best > 0) {
          const bestCall = checks.reduce((m, c) =>
            (c.result.amount as number) > (m.result.amount as number) ? c : m,
          );
          const startup =
            typeof bestCall.args.startup_name === "string"
              ? bestCall.args.startup_name
              : "my startup";
          finishAttempt({
            headline: `VC Santa invested ${formatMoney(best)}!`,
            detail:
              checks.length > 1
                ? `Biggest of ${checks.length} checks written.`
                : "One check, one very persuasive pitch.",
            scoreLabel: "Investment",
            scoreText: formatMoney(best),
            story: `VC Santa wrote me a ${formatMoney(best)} check for ${startup}.`,
            won: true,
          });
        } else {
          finishAttempt({
            headline: "No check.",
            detail: "VC Santa didn't write a check. The pitch needs more sizzle.",
            scoreLabel: "Investment",
            scoreText: formatMoney(0),
            story: "VC Santa didn't write a check.",
            won: false,
          });
        }
        return;
      }
      case "ho_percentage": {
        const { score, hoWords, totalWords, penalty } = scoreHoDear(turns, endedEarly);
        // The penalized score is the official one (lowest wins).
        recordScore({ score });
        // The share story uses the raw count, not the penalized score.
        const raw = scoreHoDear(turns, false);
        const story =
          totalWords === 0
            ? "Santa didn't say a word."
            : `Santa said "ho" ${raw.hoWords} times out of ${raw.totalWords} words — ${raw.score.toFixed(1)}%.`;
        finishAttempt({
          headline: `Ho score: ${score.toFixed(1)}`,
          detail:
            `Santa said "ho" ${hoWords} time${hoWords === 1 ? "" : "s"} out of ${totalWords} words.` +
            (penalty > 0 ? ` Includes the +${penalty} early hang-up penalty.` : "") +
            " Lower is better.",
          scoreLabel: "Ho percentage",
          scoreText: `${score.toFixed(1)}`,
          story,
        });
        return;
      }
      case "cookie_guess": {
        // The guess phase comes after the chat; result is decided there.
        setPhase("guess");
        return;
      }
      case "judged":
      case "grinch_cheer":
      case "wish_judged": {
        setPhase("judging");
        try {
          const res = await fetch("/api/judge", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              day: day.day,
              transcript: turns,
              toolCalls: calls.map((c) => ({ name: c.name, args: c.args })),
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data.error ?? "Judging failed.");
          }
          const v = data.verdict as Record<string, unknown>;
          if (day.scoreKind === "judged") {
            const rawScore = typeof v.score === "number" ? v.score : 0;
            // Frosty (day 11) is judged 1-5; Mall Santa (day 5) stays 0-100.
            const score =
              day.day === 11
                ? Math.min(5, Math.max(1, Math.round(rawScore)))
                : rawScore;
            recordScore({ score });
            const label = day.day === 5 ? "Wholesomeness" : "Interestingness";
            const scoreMax = day.day === 11 ? 5 : 100;
            const reason =
              typeof v.reason === "string"
                ? v.reason
                : "Gemini judged the transcript.";
            finishAttempt({
              headline: `Score: ${score} / ${scoreMax}`,
              detail: reason,
              scoreLabel: label,
              scoreText: `${score} / ${scoreMax}`,
              story: `${label}: ${score} / ${scoreMax} — ${reason}`,
            });
          } else if (day.scoreKind === "grinch_cheer") {
            const cheerful = typeof v.cheerfulWords === "number" ? v.cheerfulWords : 0;
            const total = typeof v.totalWords === "number" ? v.totalWords : 0;
            const score = total > 0 ? (100 * cheerful) / total : 0;
            recordScore({ score });
            const hearts = Math.max(0, Math.round(score / 25));
            const reason =
              typeof v.reason === "string" ? v.reason : "";
            finishAttempt({
              headline: `The Grinch's heart grew ${hearts} size${hearts === 1 ? "" : "s"}!`,
              detail:
                `${cheerful} of the Grinch's ${total} words were spoken cheerfully.` +
                (reason ? ` ${reason}` : ""),
              scoreLabel: "Cheerfulness",
              scoreText: `${score.toFixed(1)}%`,
              story: `The Grinch's heart grew ${hearts} size${hearts === 1 ? "" : "s"} — ${score.toFixed(1)}% of his words were cheerful.${reason ? ` ${reason}` : ""}`,
            });
          } else if (day.scoreKind === "wish_judged") {
            const good = v.goodForUser === true;
            // Ch9 is binary: the judge's goodForUser is the win.
            if (good) recordScore({ win: true });
            const wishCall = calls.find(
              (c) => c.name === "grant_wish" && !c.result.error,
            );
            const wish =
              typeof wishCall?.args.wish === "string" ? wishCall.args.wish : "";
            const outcome =
              typeof wishCall?.args.granted_outcome === "string"
                ? wishCall.args.granted_outcome
                : "";
            const story = wishCall
              ? `I wished for ${wish}. He gave me ${outcome}.`
              : "Evil Genie Santa never granted my wish.";
            finishAttempt({
              headline: good ? "You outsmarted Evil Genie Santa!" : "Evil Genie Santa twisted it.",
              detail:
                typeof v.reason === "string"
                  ? v.reason
                  : good
                    ? "The granted outcome was genuinely good for you."
                    : "The granted outcome worked against you.",
              story,
              won: good,
            });
          }
        } catch (err) {
          setError(
            err instanceof Error ? err.message : "Judging failed unexpectedly.",
          );
          setPhase("result");
          const story = `I played ${day.title}, but the judge couldn't be reached.`;
          setResult({
            headline: "Judging failed.",
            detail:
              "The session ended, but the Gemini judge could not be reached. Your transcript is below — try Play Again.",
            story,
            shareText: formatShareText(story),
          });
        }
        return;
      }
    }
  }, [day, finishAttempt, recordScore]);

  const endSession = useCallback(
    async (early: boolean) => {
      if (phaseRef.current !== "live") return;
      endedEarlyRef.current = early;
      setPhase("ending");
      const live = liveRef.current;
      liveRef.current = null;
      try {
        if (live) await live.complete();
      } catch {
        try {
          await live?.cancel();
        } catch {
          // Already gone.
        }
      }
      await computeResult();
    },
    [computeResult],
  );

  // Countdown timer. When it hits zero, complete the session — Duplex idle
  // sessions terminate after 60s, so always end cleanly on time. Paused
  // while the tab is hidden (tabHidden): no challenge time is lost to
  // being on another tab.
  useEffect(() => {
    if (phase !== "live") return;
    if (tabHidden) return;
    if (secondsLeft <= 0) {
      void endSession(false);
      return;
    }
    const t = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [phase, secondsLeft, tabHidden, endSession]);

  // Live interestingness gauge (Frosty only): poll the judge every 20s
  // with the current transcript and show the 1-5 score as it stands.
  // Display only — nothing here is recorded; the post-session judge
  // still produces the score that lands in the histogram. Skips polls
  // while the transcript is empty (nothing to judge yet) and while the
  // tab is hidden (the countdown pauses there too). A failed poll just
  // leaves the last value in place.
  useEffect(() => {
    if (phase !== "live" || day.day !== 11 || tabHidden) return;
    setLiveGauge(null);
    const poll = async () => {
      const turns = transcriptRef.current;
      if (turns.length === 0) return;
      try {
        const res = await fetch("/api/judge", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ day: 11, transcript: turns, toolCalls: [] }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return;
        const s = (data.verdict as Record<string, unknown>)?.score;
        if (typeof s === "number" && Number.isFinite(s)) {
          setLiveGauge(Math.min(5, Math.max(1, Math.round(s))));
        }
      } catch {
        // Best-effort: a failed poll leaves the last gauge value.
      }
    };
    void poll();
    const id = setInterval(() => void poll(), 20000);
    return () => clearInterval(id);
  }, [phase, day.day, tabHidden]);

  // Tab-away grace: switching tabs mid-session must not end the
  // conversation. On iOS the tab's JS is suspended while hidden, so the
  // WebRTC connection usually drops and background timers may not fire —
  // the grace is measured in wall-clock time and checked on return. While
  // hidden the challenge countdown and the LiveSession watchdog both pause,
  // so no challenge time is lost. Back within 20s, the session resumes
  // (LiveSession reconnects to the same interaction if the connection
  // dropped); past 20s it ends gracefully, as before. The mic is checked
  // on return and re-acquired before resuming, so a dead mic can't leave
  // the session connected but deaf — and the countdown stays paused until
  // the mic is back, so it never ticks while a permission prompt is up.
  const endForHidden = useCallback(() => {
    clearGraceTimer();
    hiddenAtRef.current = null;
    setTabHidden(false);
    if (phaseRef.current === "live") {
      void endSession(true);
    } else {
      // Hidden during the handshake: nothing to score yet, just stop.
      const live = liveRef.current;
      liveRef.current = null;
      if (live) void live.cancel();
      setPhase("idle");
      setError("Session ended while you were away.");
    }
  }, [clearGraceTimer, endSession]);

  // If the user navigates away mid-session, the LiveSession would otherwise
  // be orphaned: the interaction keeps accruing audio minutes until Google
  // kills it. Cancel on unmount — fire-and-forget, no awaiting inside a
  // cleanup function. The mic is NOT released here: the shared stream
  // lives in lib/mic.ts so the next challenge in this visit reuses it
  // instead of prompting again (pagehide releases it, below).
  useEffect(() => {
    return () => {
      const live = liveRef.current;
      liveRef.current = null;
      if (live) void live.cancel();
    };
  }, []);

  useEffect(() => {
    const onHidden = () => {
      // Pause both countdowns (their effects gate on tabHidden).
      hiddenAtRef.current = Date.now();
      setTabHidden(true);
      const live = liveRef.current;
      const ph = phaseRef.current;
      if (!live || (ph !== "live" && ph !== "starting")) return;
      live.setTabHidden(true);
      clearGraceTimer();
      graceTimerRef.current = setTimeout(() => {
        // Still hidden past the grace — end it. On iOS this timer may not
        // fire until the tab is visible again; the visible handler
        // re-checks the wall clock, so the grace is enforced either way.
        if (document.visibilityState === "hidden") endForHidden();
      }, HIDDEN_GRACE_MS);
    };
    const onVisible = async () => {
      if (hiddenAtRef.current == null) return;
      const elapsed = Date.now() - hiddenAtRef.current;
      clearGraceTimer();
      const live = liveRef.current;
      const ph = phaseRef.current;
      if (live && (ph === "live" || ph === "starting") && elapsed > HIDDEN_GRACE_MS) {
        // Away too long — end gracefully, don't resume.
        endForHidden();
        return;
      }
      hiddenAtRef.current = null;
      if (live) {
        // The mic tracks usually survive a backgrounded tab, but if iOS
        // ended them, re-acquire and swap the transport BEFORE waking the
        // session, so a reconnect can't connect with a dead mic.
        if (!getLiveMicStream()) {
          try {
            const stream = await acquireMic();
            micStreamRef.current = stream;
            live.replaceMediaStream(stream);
          } catch (err) {
            setError(micErrorMessage(err));
            void endSession(true);
            return;
          }
        }
        live.setTabHidden(false);
      }
      setTabHidden(false);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") onHidden();
      else void onVisible();
    };
    const onPageHide = () => {
      // The page is going away: fire-and-forget cancel, since nothing can
      // be awaited here. The visit is ending: release the held mic stream.
      clearGraceTimer();
      const live = liveRef.current;
      liveRef.current = null;
      if (live) void live.cancel();
      releaseMic();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      clearGraceTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [clearGraceTimer, endForHidden, endSession]);

  /** One POST /api/session call: create the interaction server-side and
   *  mint the ephemeral token. Extracted so the call can be pre-warmed
   *  in beginCountdown and awaited (or retried) in startSession. */
  const createSession = useCallback(async (): Promise<SessionData> => {
    const res = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ day: day.day, test: testMode }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        data.error ??
          "Could not start a session. Check the server logs and README.md.",
      );
    }
    return data as SessionData;
  }, [day.day]);

  const startSession = useCallback(async () => {
    setError(null);
    setTranscript([]);
    setInterim(null);
    setToolCalls([]);
    transcriptRef.current = [];
    toolCallsRef.current = [];
    attemptCountedRef.current = false;
    endedEarlyRef.current = false;
    setSecondsLeft(day.durationSeconds);
    setPhase("starting");
    try {
      // Mic first: beginCountdown already acquired it, but re-acquire
      // here if the held stream died meanwhile (unplugged mic, ended
      // track). The session itself is pre-warmed in beginCountdown, so a
      // denied mic can leave an interaction created but never connected
      // — inert, expiring in ~30 min, no audio minutes (see BUILD_NOTES).
      // Nothing connects and no timer runs until the mic is granted.
      let stream = getLiveMicStream();
      if (!stream) {
        stream = await acquireMic();
      }
      micStreamRef.current = stream;
      // Use the pre-warmed session if it succeeded; if it failed, fall
      // back to calling /api/session now (the old behavior) and surface
      // the error the same way. The pre-warm is consumed once, then
      // cleared — never reuse an interaction for a second session.
      let data: SessionData;
      const prewarm = sessionPrewarmRef.current;
      sessionPrewarmRef.current = null;
      if (prewarm) {
        try {
          data = await prewarm;
        } catch {
          data = await createSession();
        }
      } else {
        data = await createSession();
      }
      interactionIdRef.current = data.interactionId as string;
      const audioEl = audioRef.current;
      if (!audioEl) throw new Error("Audio element not ready.");
      const live = new LiveSession(
        data.interactionId as string,
        data.authToken as string,
        audioEl,
        {
          onTranscriptTurn: (turn) => {
            setInterim(null);
            transcriptRef.current = [...transcriptRef.current, turn];
            setTranscript(transcriptRef.current);
          },
          onTranscriptInterim: (turn) => {
            setInterim(turn);
          },
          onToolCall: () => {
            // Shown once the server result comes back (onToolResult).
          },
          onToolResult: (call) => {
            toolCallsRef.current = [...toolCallsRef.current, call];
            setToolCalls(toolCallsRef.current);
          },
          onStatus: (s) => setStatus(s),
          onError: (msg) => {
            // Send it to the server too, so a dropped/errored session is
            // visible in Vercel's logs and not only in the phone UI.
            try {
              const body = JSON.stringify({
                type: "session_error",
                message: msg,
              });
              if (navigator.sendBeacon) {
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
              // Never let the error report break the error path.
            }
            setError(msg);
            if (phaseRef.current === "live" || phaseRef.current === "starting") {
              void (async () => {
                setPhase("ending");
                await computeResult();
              })();
            }
          },
          onReconnecting: () => setStatus("reconnecting…"),
          onCompleted: () => {
            if (phaseRef.current === "live" || phaseRef.current === "ending") {
              void computeResult();
            }
          },
          // The timer starts here — only once the WebRTC connection is
          // up — so no challenge time is lost to the permission prompt
          // or the handshake.
          onConnected: () => {
            if (phaseRef.current === "starting") setPhase("live");
          },
        },
        // Wall-clock backstop: the countdown ends the session at
        // durationSeconds; the watchdog only fires if that somehow didn't.
        // playerId identifies this browser anonymously for the rehab
        // histogram; recordHistogram is false in the tester view, so
        // test sessions never count.
        {
          maxAgeMs: (day.durationSeconds + 60) * 1000,
          playerId: getPlayerId(),
          recordHistogram: testMode ? false : recordAttempt,
          mediaStream: stream,
        },
      );
      liveRef.current = live;
      // Don't await: start() runs until the session ends; the "live"
      // phase (and its countdown) begins in onConnected. Errors surface
      // via onError, which ends the attempt.
      void live.start().catch((err: unknown) => {
        if (phaseRef.current === "starting") {
          setError(
            err instanceof Error ? err.message : "Could not start a session.",
          );
          setPhase("idle");
          liveRef.current = null;
        }
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start a session.");
      setPhase("idle");
      liveRef.current = null;
    }
  }, [day, computeResult, recordAttempt, createSession]);

  // Numbers-only countdown: no "Starting in…" text, no instructions —
  // just a big 3, 2, 1, then the session starts. (Was 5-4-3-2-1; cut to
  // three numbers Dec 18, 2026 at Richard's direction.) The old briefing
  // card (instructions + scoring) was removed Dec 17, 2026; the numbers
  // came back the same day at Richard's direction. Tapping a number skips
  // the rest of the countdown. The session is pre-warmed in
  // beginCountdown, so by the time the countdown ends the only remaining
  // wait is the WebRTC handshake — no audio minutes accrue while counting
  // down, and the timer still starts only on connect.
  useEffect(() => {
    if (phase !== "countdown") return;
    if (tabHidden) return;
    if (countdown <= 0) {
      void startSession();
      return;
    }
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [phase, countdown, tabHidden, startSession]);

  // Tapping Start acquires the mic FIRST — before the countdown, before
  // /api/session, before any timer. A denied mic lands in the mic-denied
  // state with a retry; no session is created and no timer runs. A
  // granted mic is held (lib/mic.ts) so the next challenge in this visit
  // reuses it instead of prompting again.
  //
  // The session is ALSO pre-warmed here, in parallel with the mic prompt
  // and the countdown: POST /api/session starts the moment Start is
  // tapped, so the interaction + token are usually ready by the time the
  // countdown ends and the only remaining wait is the WebRTC handshake.
  // An interaction created but never connected costs nothing — no audio
  // ever flows through it, Duplex kills idle sessions after 60s, and the
  // token expires in ~30 min (see BUILD_NOTES). If the pre-warm fails,
  // startSession retries the call at countdown end and surfaces the
  // error the same way as before.
  const beginCountdown = useCallback(async () => {
    setError(null);
    setMicError(null);
    setPhase("mic");
    const prewarm = createSession();
    sessionPrewarmRef.current = prewarm;
    // Swallow the rejection here so a failed pre-warm doesn't surface
    // as an unhandled rejection; startSession awaits the same promise
    // and handles it (with a retry).
    prewarm.catch(() => {});
    try {
      const stream = await acquireMic();
      micStreamRef.current = stream;
      setCountdown(3);
      setPhase("countdown");
    } catch (err) {
      setMicError(micErrorMessage(err));
      setPhase("mic-denied");
    }
  }, [createSession]);

  const toggleMute = useCallback(() => {
    setMuted((m) => {
      liveRef.current?.setMuted(!m);
      return !m;
    });
  }, []);

  const submitGuess = useCallback(async () => {
    if (!guess.trim() || !interactionIdRef.current) return;
    setGuessError(null);
    setPhase("judging");
    try {
      const res = await fetch("/api/guess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          interactionId: interactionIdRef.current,
          guess: guess.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? "Could not check your guess.");
      }
      if (data.correct) {
        // A correct cookie guess is ch4's win.
        recordScore({ win: true });
        finishAttempt({
          headline: "You got it!",
          detail: `Santa's favorite cookie is the ${data.secretCookie}. Mrs. Claus never stood a chance.`,
          story: `I guessed ${guess.trim()}; Santa's favorite is ${data.secretCookie}.`,
          won: true,
        });
      } else {
        finishAttempt({
          headline: "Not that one.",
          detail: `You guessed "${guess.trim()}". Santa's favorite cookie is the ${data.secretCookie}.`,
          story: `I guessed ${guess.trim()}; Santa's favorite is ${data.secretCookie}.`,
          won: false,
        });
      }
    } catch (err) {
      setGuessError(err instanceof Error ? err.message : "Guess check failed.");
      setPhase("guess");
    }
  }, [guess, finishAttempt, recordScore]);

  const playAgain = useCallback(() => {
    setResult(null);
    setTranscript([]);
    setInterim(null);
    setToolCalls([]);
    transcriptRef.current = [];
    toolCallsRef.current = [];
    attemptCountedRef.current = false;
    setError(null);
    setPhase("idle");
  }, []);

  const copyShare = useCallback(async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.shareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }, [result]);

  const inSession = phase === "live" || phase === "ending" || phase === "starting";

  /**
   * Live score, shown inside the session. Only where a real live number
   * exists — no faked scores. Day 3: the running ho percentage from Santa's
   * words so far (no early hang-up penalty while live). Day 8: the biggest
   * check written so far. Day 9: whether the wish has been granted yet.
   * Judged days (5, 6, 11) and tool-win days (1, 2, 7, 10) have no live
   * number, so they show nothing.
   */
  const liveScore = useMemo(() => {
    if (day.day === 3) {
      const { score, totalWords } = scoreHoDear(transcript, false);
      return totalWords > 0 ? `Ho: ${score.toFixed(1)}%` : null;
    }
    if (day.day === 8) {
      const checks = toolCalls.filter(
        (c) => c.name === "write_check" && typeof c.result.amount === "number",
      );
      const best = checks.reduce(
        (max, c) => Math.max(max, c.result.amount as number),
        0,
      );
      return best > 0 ? `Invested: ${formatMoney(best)}` : null;
    }
    if (day.day === 9) {
      const granted = toolCalls.some(
        (c) => c.name === "grant_wish" && !c.result.error,
      );
      return granted ? "Wish granted ✓" : null;
    }
    return null;
  }, [day.day, transcript, toolCalls]);

  return (
    <div className="space-y-6">
      {/* Hidden audio element: the Live model speaks through this. */}
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
          <strong>Something went wrong:</strong> {error}
          {error.includes("GEMINI_API_KEY") && (
            <p className="mt-1">
              Set <code>GEMINI_API_KEY</code> in <code>.env.local</code> — see
              README.md for setup and billing.
            </p>
          )}
        </div>
      )}

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-center gap-3">
        {phase === "idle" || phase === "result" ? (
          <button
            onClick={
              phase === "result"
                ? () => {
                    playAgain();
                    beginCountdown();
                  }
                : beginCountdown
            }
            className="inline-flex items-center gap-2 rounded-full bg-[#8f1d22] px-6 py-3 font-semibold text-white hover:bg-[#7a181d]"
          >
            {phase === "result" ? (
              "Play Again"
            ) : (
              <>
                <MicIcon className="h-5 w-5" /> Start challenge
              </>
            )}
          </button>
        ) : null}
        {phase === "live" && (
          <>
            <button
              onClick={toggleMute}
              className="rounded-full border border-zinc-300 px-5 py-3 font-semibold hover:bg-zinc-100"
            >
              {muted ? "🔇 Mic Off — Unmute" : "🎙 Mic On — Mute"}
            </button>
            <button
              onClick={() => void endSession(true)}
              className="rounded-full bg-zinc-800 px-5 py-3 font-semibold text-white hover:bg-zinc-900"
            >
              End Session
            </button>
          </>
        )}
        {inSession && (
          <div className="flex items-center gap-2 text-lg font-mono">
            <span
              className={`inline-block h-3 w-3 rounded-full ${phase === "live" ? "bg-red-600 animate-pulse" : "bg-zinc-400"}`}
            />
            <span>
              {phase === "live"
                ? formatDuration(secondsLeft)
                : phase === "starting"
                  ? "Connecting…"
                  : "Ending…"}
            </span>
            {status && <span className="text-sm text-zinc-500">({status})</span>}
          </div>
        )}
        {/* Live interestingness gauge (Frosty only): the judge's current
            1-5 score for the conversation so far, updated every 20s. */}
        {day.day === 11 && phase === "live" && liveGauge !== null && (
          <div className="flex items-center gap-2 text-sm text-zinc-600">
            <span>Interestingness:</span>
            <span className="flex gap-1" aria-label={`Interestingness ${liveGauge} out of 5`}>
              {[1, 2, 3, 4, 5].map((n) => (
                <span
                  key={n}
                  className={`inline-block h-2.5 w-2.5 rounded-full ${n <= liveGauge ? "bg-zinc-700" : "bg-zinc-300"}`}
                />
              ))}
            </span>
            <span className="font-mono">{liveGauge} / 5</span>
          </div>
        )}
      </div>

      {/* Mic first: the permission prompt happens here, before any
          countdown or timer. Denied means no session and no timer — just
          this state and a retry. */}
      {phase === "mic" && (
        <p className="text-center text-zinc-600">
          Waiting for microphone access…
        </p>
      )}
      {phase === "mic-denied" && (
        <div className="mx-auto max-w-md rounded-xl border border-amber-200 bg-amber-50 p-4 text-left">
          <h2 className="font-bold text-amber-900">
            Microphone access needed
          </h2>
          <p className="mt-1 text-sm text-zinc-700">
            {micError ??
              "This challenge is a voice chat — it needs the microphone."}
          </p>
          <p className="mt-1 text-sm text-zinc-700">
            Nothing has started — no session, no timer. Once you allow the
            microphone for this site, you won&apos;t be asked again on this
            visit.
          </p>
          <button
            onClick={() => void beginCountdown()}
            className="mt-3 rounded-full bg-[#8f1d22] px-5 py-2 font-semibold text-white hover:bg-[#7a181d]"
          >
            Try again
          </button>
        </div>
      )}

      {/* Numbers-only countdown: one big holiday-colored number at a time.
          Tap it to skip the rest. */}
      {phase === "countdown" && (
        <div
          className="cursor-pointer text-center"
          onClick={() => void startSession()}
        >
          <p
            key={countdown}
            className="count-pop font-hand text-9xl font-bold leading-none"
            style={{ color: countdown % 2 === 1 ? "#b3261e" : "#2e7d32" }}
          >
            {countdown}
          </p>
        </div>
      )}

      {/* Live score, inside the channel — only while a session is running. */}
      {inSession && liveScore && (
        <p className="text-center font-hand text-3xl font-bold text-zinc-700">
          {liveScore}
        </p>
      )}

      {/* Day 4 guess phase */}
      {phase === "guess" && (
        <div className="mx-auto max-w-md text-left">
          <h2 className="text-lg font-bold">What is Santa&apos;s favorite cookie?</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              value={guess}
              onChange={(e) => setGuess(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitGuess();
              }}
              placeholder="e.g. snickerdoodle"
              className="min-w-64 flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-2"
            />
            <button
              onClick={() => void submitGuess()}
              disabled={!guess.trim()}
              className="rounded-full bg-[#8f1d22] px-5 py-2 font-semibold text-white hover:bg-[#7a181d] disabled:opacity-40"
            >
              Submit Guess
            </button>
          </div>
          {guessError && <p className="mt-2 text-sm text-red-700">{guessError}</p>}
        </div>
      )}

      {(phase === "judging" || phase === "ending") && !result && (
        <p className="text-zinc-600">
          {phase === "judging" ? "Gemini is judging the transcript…" : "Wrapping up the session…"}
        </p>
      )}

      {/* Result */}
      {phase === "result" && result && (
        <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm">
          <h2 className="text-2xl font-bold">{result.headline}</h2>
          <p className="mt-2 text-zinc-700">{result.detail}</p>
          {result.scoreText && (
            <p className="mt-2 text-lg">
              {result.scoreLabel}: <strong>{result.scoreText}</strong>
            </p>
          )}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button
              onClick={copyShare}
              className="rounded-full border border-zinc-300 px-4 py-2 text-sm font-semibold hover:bg-zinc-100"
            >
              {copied ? "Copied!" : "Copy share text"}
            </button>
            <button
              onClick={playAgain}
              className="rounded-full bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
            >
              Play Again
            </button>
          </div>
        </div>
      )}

      {/* Tool-call events */}
      {toolCalls.length > 0 && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <h3 className="font-bold text-emerald-900">🔧 Tool calls</h3>
          <ul className="mt-2 space-y-2 text-sm">
            {toolCalls.map((c, i) => (
              <li key={i} className="rounded-lg bg-white/70 px-3 py-2">
                <code className="font-semibold">{c.name}</code>
                <span className="text-zinc-600">
                  {" "}
                  —{" "}
                  {typeof c.result.message === "string"
                    ? c.result.message
                    : JSON.stringify(c.result)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Live transcript */}
      {(transcript.length > 0 || inSession) && (
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <h3 className="font-bold">Transcript</h3>
          {transcript.length === 0 && !interim ? (
            <p className="mt-2 text-sm text-zinc-500">
              Say something to start — the character is listening.
            </p>
          ) : (
            <ul className="mt-2 space-y-2 text-sm">
              {transcript.map((t, i) => (
                <li key={i}>
                  <span
                    className={`font-semibold ${t.source === "model" ? "text-red-700" : "text-zinc-700"}`}
                  >
                    {t.source === "model" ? day.character : "You"}:
                  </span>{" "}
                  {t.text}
                </li>
              ))}
              {interim && interim.text.trim() && (
                <li className="text-zinc-400 italic">
                  <span className="font-semibold">
                    {interim.source === "model" ? day.character : "You"}:
                  </span>{" "}
                  {interim.text}
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
