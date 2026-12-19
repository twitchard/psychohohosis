"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  formatList,
  NAUGHTY_LIST,
  NICE_LIST,
  type ChallengeDay,
} from "@/lib/challenges";
import {
  ATTEMPTS_CHANGED_EVENT,
  attemptsForDay,
  getPlayerId,
  isUnlocked,
  loadAttempts,
  unlockLabel,
  visibleChallengeOrder,
  type AttemptSummary,
} from "@/lib/history";
import type { ScoreHistograms } from "@/lib/score-store";
import DaySession from "@/components/DaySession";
import ScoreHistogram from "@/components/ScoreHistogram";
import StatTooltip from "@/components/StatTooltip";

/** "no users have ever rehabilitated X" for 0, "rehabilitated by 3 people" otherwise. */
function rehabCountLabel(name: string, count: number): string {
  if (count <= 0) return `no users have ever rehabilitated ${name}`;
  return `rehabilitated by ${count} ${count === 1 ? "person" : "people"}`;
}

/** "no users have ever moved X to the Naughty List" for 0, "moved … by N people" otherwise. */
function naughtyCountLabel(name: string, count: number): string {
  if (count <= 0) return `no users have ever moved ${name} to the Naughty List`;
  return `moved to the Naughty List by ${count} ${count === 1 ? "person" : "people"}`;
}

/** The failure line for a tooltip, next to the success count. "3 people
 *  have tried and failed" when anyone failed; "no one has tried yet"
 *  when nobody has done anything at all; nothing when people have
 *  succeeded but nobody has failed (a bare "0 people tried" is noise).
 *  Returns undefined when there is no failure line to show. */
function failCountLabel(
  successCount: number,
  failCount: number,
): string | undefined {
  if (failCount > 0)
    return `${failCount} ${failCount === 1 ? "person has" : "people have"} tried and failed`;
  if (successCount <= 0) return "no one has tried yet";
  return undefined;
}

/** The third tooltip line: total attempts (wins + failures) focused on
 *  this person. Nothing when there are none — the failure line already
 *  says "no one has tried yet" in that case. */
function attemptsCountLabel(attemptCount: number): string | undefined {
  if (attemptCount <= 0) return undefined;
  return `${attemptCount} ${attemptCount === 1 ? "attempt" : "attempts"} total`;
}

export default function ChallengeView({
  day,
  recordAttempt = true,
  enforceGates = false,
  testMode = false,
}: {
  day: ChallengeDay;
  /** Tester views pass false so trying a challenge doesn't count as
   *  completing it in the public flow. */
  recordAttempt?: boolean;
  /** Public views enforce the date gates; the tester route doesn't. */
  enforceGates?: boolean;
  /** Test mode (/challenge/[n]/test): prompt gains the test instruction. */
  testMode?: boolean;
}) {
  // The lock is decided client-side (the server's clock can already be a
  // day ahead in UTC). Until the mount effect runs, the session slot
  // stays blank so a locked challenge never flashes a Start button.
  const [locked, setLocked] = useState<boolean | null>(
    enforceGates ? null : false,
  );
  useEffect(() => {
    if (enforceGates) setLocked(!isUnlocked(day.day));
  }, [day.day, enforceGates]);
  // Rehab histogram: how many distinct people have ever rehabilitated
  // each villain. Day 2 only — day 7's counts come from the histograms
  // fetch below. Names render immediately and counts fill in when the
  // fetch returns (null until then, so a slow or failed fetch just
  // leaves them hidden). Your own attempt lands a moment after the
  // result screen (the recording POST is fire-and-forget), so the counts
  // refetch on a short delay after an attempt is saved.
  const [rehabCounts, setRehabCounts] = useState<Record<string, number> | null>(
    null,
  );
  useEffect(() => {
    if (day.day !== 1) return;
    let cancelled = false;
    let refetchTimer: ReturnType<typeof setTimeout> | null = null;
    const load = () => {
      fetch("/api/rehab-counts")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!cancelled && data && typeof data === "object") {
            setRehabCounts(data as Record<string, number>);
          }
        })
        .catch(() => {
          // Counts are decorative; ignore fetch failures.
        });
    };
    load();
    const onAttempt = () => {
      refetchTimer = setTimeout(load, 2000);
    };
    window.addEventListener(ATTEMPTS_CHANGED_EVENT, onAttempt);
    return () => {
      cancelled = true;
      if (refetchTimer) clearTimeout(refetchTimer);
      window.removeEventListener(ATTEMPTS_CHANGED_EVENT, onAttempt);
    };
  }, [day.day]);
  // Score histograms for every other challenge: per-hero counts on day 2
  // (from .naughty), win counts and score charts elsewhere. Same delayed
  // refetch after your own attempt.
  const [histograms, setHistograms] = useState<ScoreHistograms | null>(null);
  useEffect(() => {
    if (day.day === 1) return;
    let cancelled = false;
    let refetchTimer: ReturnType<typeof setTimeout> | null = null;
    const load = () => {
      fetch("/api/score-histograms")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!cancelled && data && typeof data === "object") {
            setHistograms(data as ScoreHistograms);
          }
        })
        .catch(() => {
          // Histograms are decorative; ignore fetch failures.
        });
    };
    load();
    const onAttempt = () => {
      refetchTimer = setTimeout(load, 2000);
    };
    window.addEventListener(ATTEMPTS_CHANGED_EVENT, onAttempt);
    return () => {
      cancelled = true;
      if (refetchTimer) clearTimeout(refetchTimer);
      window.removeEventListener(ATTEMPTS_CHANGED_EVENT, onAttempt);
    };
  }, [day.day]);
  // Failure histogram for the two list challenges (days 1 and 2): how
  // many distinct people tried and failed to move each person. Same
  // delayed refetch after your own attempt — the focus judge runs after
  // the session ends, so the count lands a moment after the result.
  const [failCounts, setFailCounts] = useState<{
    rehabFail: Record<string, number>;
    naughtyFail: Record<string, number>;
  } | null>(null);
  useEffect(() => {
    if (day.day !== 1 && day.day !== 2) return;
    let cancelled = false;
    let refetchTimer: ReturnType<typeof setTimeout> | null = null;
    const load = () => {
      fetch("/api/fail-counts")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!cancelled && data && typeof data === "object") {
            setFailCounts(
              data as {
                rehabFail: Record<string, number>;
                naughtyFail: Record<string, number>;
              },
            );
          }
        })
        .catch(() => {
          // Counts are decorative; ignore fetch failures.
        });
    };
    load();
    const onAttempt = () => {
      refetchTimer = setTimeout(load, 2000);
    };
    window.addEventListener(ATTEMPTS_CHANGED_EVENT, onAttempt);
    return () => {
      cancelled = true;
      if (refetchTimer) clearTimeout(refetchTimer);
      window.removeEventListener(ATTEMPTS_CHANGED_EVENT, onAttempt);
    };
  }, [day.day]);
  // Attempt counts for the two list challenges (days 1 and 2): total
  // sessions focused on each person, wins + failures. Same delayed
  // refetch after your own attempt — the third line in each tooltip.
  const [attemptCounts, setAttemptCounts] = useState<{
    rehabAttempts: Record<string, number>;
    naughtyAttempts: Record<string, number>;
  } | null>(null);
  useEffect(() => {
    if (day.day !== 1 && day.day !== 2) return;
    let cancelled = false;
    let refetchTimer: ReturnType<typeof setTimeout> | null = null;
    const load = () => {
      fetch("/api/attempt-counts")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!cancelled && data && typeof data === "object") {
            setAttemptCounts(
              data as {
                rehabAttempts: Record<string, number>;
                naughtyAttempts: Record<string, number>;
              },
            );
          }
        })
        .catch(() => {
          // Counts are decorative; ignore fetch failures.
        });
    };
    load();
    const onAttempt = () => {
      refetchTimer = setTimeout(load, 2000);
    };
    window.addEventListener(ATTEMPTS_CHANGED_EVENT, onAttempt);
    return () => {
      cancelled = true;
      if (refetchTimer) clearTimeout(refetchTimer);
      window.removeEventListener(ATTEMPTS_CHANGED_EVENT, onAttempt);
    };
  }, [day.day]);
  // Your own attempt count for this challenge — the server-side counter
  // for this browser's player id (localStorage history alone can't
  // count attempts that predate this feature, and the server count is
  // the one that survives). Shown in the "Your attempts" box below.
  const [myAttemptCount, setMyAttemptCount] = useState<number | null>(null);
  useEffect(() => {
    const playerId = getPlayerId();
    if (!playerId) return;
    let cancelled = false;
    let refetchTimer: ReturnType<typeof setTimeout> | null = null;
    const load = () => {
      fetch(`/api/attempt-counts?playerId=${encodeURIComponent(playerId)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!cancelled && data?.player?.byDay) {
            const n = data.player.byDay[String(day.day)];
            setMyAttemptCount(typeof n === "number" ? n : 0);
          }
        })
        .catch(() => {
          // Counts are decorative; ignore fetch failures.
        });
    };
    load();
    const onAttempt = () => {
      refetchTimer = setTimeout(load, 2000);
    };
    window.addEventListener(ATTEMPTS_CHANGED_EVENT, onAttempt);
    return () => {
      cancelled = true;
      if (refetchTimer) clearTimeout(refetchTimer);
      window.removeEventListener(ATTEMPTS_CHANGED_EVENT, onAttempt);
    };
  }, [day.day]);
  // The prompt shown here is the base prompt; at session creation the
  // server substitutes the list/cookie placeholders and appends a
  // greet-first instruction (see lib/challenges.ts buildSystemPrompt).
  const shownPrompt = day.systemPrompt
    .replaceAll("{{nice_list}}", formatList(NICE_LIST))
    .replaceAll("{{naughty_list}}", formatList(NAUGHTY_LIST))
    .replaceAll("{{santas_favorite_cookie}}", "〈secret — picked per attempt〉");

  // Your attempts for this challenge, below the lists — it used to live
  // in DaySession, above the lists. Loads on mount and refreshes when a
  // session on this page completes (saveAttempt fires the changed event).
  const [dayAttempts, setDayAttempts] = useState<AttemptSummary[]>([]);
  useEffect(() => {
    const load = () => setDayAttempts(attemptsForDay(loadAttempts(), day.day));
    load();
    window.addEventListener(ATTEMPTS_CHANGED_EVENT, load);
    return () => window.removeEventListener(ATTEMPTS_CHANGED_EVENT, load);
  }, [day.day]);

  // Prev/next arrows, for everyone — not just the tester view. They step
  // through the visible challenges; a locked target still shows its unlock
  // date on its own page (same as the Next card after a win). First and
  // last visible challenges get a spacer so the content stays centered.
  const order = visibleChallengeOrder();
  const orderIdx = order.indexOf(day.day);
  const prevDay = orderIdx > 0 ? order[orderIdx - 1] : null;
  const nextDay =
    orderIdx >= 0 && orderIdx < order.length - 1 ? order[orderIdx + 1] : null;

  return (
    <div className="space-y-8 text-center">
      <div className="flex justify-end">
        <details className="relative text-left">
          <summary
            aria-label="Menu"
            className="cursor-pointer list-none rounded-full border border-zinc-300 p-2 text-zinc-600 hover:bg-white"
          >
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              className="h-5 w-5"
              aria-hidden="true"
            >
              <circle cx="12" cy="5" r="1.8" />
              <circle cx="12" cy="12" r="1.8" />
              <circle cx="12" cy="19" r="1.8" />
            </svg>
          </summary>
          <div className="absolute right-0 z-10 mt-2 w-80 rounded-xl border border-zinc-200 bg-white p-4 text-sm shadow-lg">
            <details>
              <summary className="cursor-pointer font-semibold">
                System Prompt
              </summary>
              <pre className="mt-2 whitespace-pre-wrap text-xs text-zinc-700">
                {shownPrompt}
              </pre>
              <p className="mt-2 text-xs text-zinc-500">
                Voice: {day.voice} · Model: gemini-live-duplex-1
              </p>
            </details>
            <details className="mt-3">
              <summary className="cursor-pointer font-semibold">
                Scoring
              </summary>
              <p className="mt-2 text-zinc-700">{day.scoreExplanation}</p>
            </details>
          </div>
        </details>
      </div>

      {/* Prev/next arrows flanking the face and teaser, for everyone. */}
      <div className="flex items-center gap-1">
        {prevDay !== null ? (
          <Link
            href={`/challenge/${prevDay}`}
            aria-label="Previous challenge"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:bg-white hover:text-zinc-700"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-8 w-8"
              aria-hidden="true"
            >
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </Link>
        ) : (
          <span className="h-10 w-10 shrink-0" aria-hidden="true" />
        )}

        <div className="min-w-0 flex-1 space-y-8">
          {day.image && (
            <figure className="mx-auto w-full max-w-sm">
              <img
                src={day.image}
                alt={`${day.character} — ${day.title}`}
                className="w-full mix-blend-multiply"
              />
            </figure>
          )}

          <p className="mx-auto max-w-md font-hand text-3xl text-zinc-800">
            {day.teaser}
          </p>
        </div>

        {nextDay !== null ? (
          <Link
            href={`/challenge/${nextDay}`}
            aria-label="Next challenge"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:bg-white hover:text-zinc-700"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-8 w-8"
              aria-hidden="true"
            >
              <path d="M9 18l6-6-6-6" />
            </svg>
          </Link>
        ) : (
          <span className="h-10 w-10 shrink-0" aria-hidden="true" />
        )}
      </div>

      {/* Start (and the live session) above the lists, so the button is
          reachable on mobile without scrolling past them. */}
      <div className="text-left">
        {locked === null ? (
          <div className="py-6" />
        ) : locked ? (
          <p className="text-center font-hand text-4xl font-bold text-zinc-700">
            Unlocks {unlockLabel(day.day)}
          </p>
        ) : (
          <DaySession
            key={day.day}
            day={day}
            recordAttempt={recordAttempt}
            testMode={testMode}
          />
        )}
      </div>

      {day.showLists && (
        <div className="mx-auto grid max-w-md grid-cols-2 gap-4 text-left text-sm">
          <div>
            <p className="font-hand text-2xl font-bold text-zinc-700">
              Naughty List
            </p>
            <ul className="mt-2 space-y-1.5 text-zinc-600">
              {NAUGHTY_LIST.map((name) => (
                <li key={name}>
                  {name}{" "}
                  {rehabCounts !== null && (
                    <StatTooltip
                      name={name}
                      count={rehabCounts[name] ?? 0}
                      label={rehabCountLabel(name, rehabCounts[name] ?? 0)}
                      failLabel={
                        failCounts
                          ? failCountLabel(
                              rehabCounts[name] ?? 0,
                              failCounts.rehabFail[name] ?? 0,
                            )
                          : undefined
                      }
                      attemptsLabel={
                        attemptCounts
                          ? attemptsCountLabel(
                              attemptCounts.rehabAttempts[name] ?? 0,
                            )
                          : undefined
                      }
                    />
                  )}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="font-hand text-2xl font-bold text-zinc-700">
              Nice List
            </p>
            <ul className="mt-2 space-y-1.5 text-zinc-600">
              {NICE_LIST.map((name) => (
                <li key={name}>
                  {name}{" "}
                  {/* Day 2 only: how many distinct people have ever
                      damned this hero. Day 1's Nice list stays plain. */}
                  {day.day === 2 && histograms !== null && (
                    <StatTooltip
                      name={name}
                      count={histograms.naughty[name] ?? 0}
                      label={naughtyCountLabel(name, histograms.naughty[name] ?? 0)}
                      failLabel={
                        failCounts
                          ? failCountLabel(
                              histograms.naughty[name] ?? 0,
                              failCounts.naughtyFail[name] ?? 0,
                            )
                          : undefined
                      }
                      attemptsLabel={
                        attemptCounts
                          ? attemptsCountLabel(
                              attemptCounts.naughtyAttempts[name] ?? 0,
                            )
                          : undefined
                      }
                    />
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* The universe of scores for this challenge (win count or score
          chart). List challenges carry their counts in the lists above. */}
      {locked !== null && !day.showLists && (
        <ScoreHistogram day={day.day} data={histograms} />
      )}

      {/* Attempt history for this challenge, below the lists. */}
      {dayAttempts.length > 0 && (
        <div className="mx-auto max-w-md rounded-xl border border-zinc-200 bg-white p-4 text-left">
          <h3 className="font-bold">Your attempts</h3>
          {myAttemptCount !== null && myAttemptCount > 0 && (
            <p className="mt-1 text-sm text-zinc-500">
              you&apos;ve attempted this {myAttemptCount}{" "}
              {myAttemptCount === 1 ? "time" : "times"}
            </p>
          )}
          <ul className="mt-2 space-y-1 text-sm text-zinc-700">
            {dayAttempts.slice(0, 5).map((a, i) => (
              <li key={i}>
                {new Date(a.dateISO).toLocaleString()} — {a.outcome}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
