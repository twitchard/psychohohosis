"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getChallenge } from "@/lib/challenges";
import {
  ATTEMPTS_CHANGED_EVENT,
  isUnlocked,
  latestAttemptPerDay,
  loadAttempts,
  nextUncompletedDay,
  pickCurrentDay,
  unlockLabel,
  type AttemptSummary,
} from "@/lib/history";
import ChallengeView from "@/components/ChallengeView";
import PastChallenges from "@/components/PastChallenges";

/**
 * The landing page IS the challenge: the first uncompleted challenge in
 * sequence order (challenge 1 first), not today's date. A challenge you
 * already finished is skipped; a locked one shows its unlock date
 * instead of a Start button. Past Challenges appears below it only once
 * at least one challenge has been completed.
 */
export default function HomePage() {
  const [currentDay, setCurrentDay] = useState<number | null>(1);
  const [attempts, setAttempts] = useState<AttemptSummary[]>([]);

  // On mount, load history and jump to the first uncompleted challenge.
  useEffect(() => {
    const loaded = loadAttempts();
    setAttempts(loaded);
    setCurrentDay(pickCurrentDay(loaded));
  }, []);

  // A completion anywhere (including this page's own session) refreshes
  // history so Past Challenges shows up without a reload. The current
  // challenge never swaps out from under a finished session — moving on
  // is the user's choice via the Up Next card below.
  useEffect(() => {
    const refresh = () => setAttempts(loadAttempts());
    window.addEventListener(ATTEMPTS_CHANGED_EVENT, refresh);
    return () =>
      window.removeEventListener(ATTEMPTS_CHANGED_EVENT, refresh);
  }, []);

  const current = currentDay !== null ? getChallenge(currentDay) : undefined;
  const past = latestAttemptPerDay(attempts);
  const currentCompleted =
    currentDay !== null && attempts.some((a) => a.day === currentDay);
  const nextDay =
    currentDay !== null ? nextUncompletedDay(attempts, currentDay) : null;
  const next = nextDay !== null ? getChallenge(nextDay) : undefined;
  const nextLocked = nextDay !== null && !isUnlocked(nextDay);

  return (
    <div>
      {current ? (
        <ChallengeView day={current} enforceGates />
      ) : (
        <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center">
          <h1 className="text-3xl font-extrabold tracking-tight">
            You&apos;ve completed all eleven challenges!
          </h1>
          <p className="mt-2 text-zinc-700">
            Every challenge is done. Relive a favorite below — or run one
            back and beat your score.
          </p>
        </section>
      )}

      {/* Finished the challenge on this page — offer the next one. */}
      {current && currentCompleted && next && (
        <section className="mt-8 rounded-xl border border-zinc-200 bg-white p-5 shadow-sm">
          <h2 className="text-xl font-bold">
            Done — up next: {next.title}
          </h2>
          <p className="mt-1 text-zinc-700">{next.teaser}</p>
          {nextLocked ? (
            <p className="mt-3 font-hand text-2xl font-bold text-zinc-700">
              Unlocks {unlockLabel(nextDay)}
            </p>
          ) : (
            <Link
              href={`/challenge/${nextDay}`}
              className="mt-3 inline-block rounded-full bg-red-700 px-5 py-2 font-semibold text-white hover:bg-red-800"
            >
              Play →
            </Link>
          )}
        </section>
      )}

      {/* Just finished the last remaining challenge. */}
      {current && currentCompleted && nextDay === null && (
        <section className="mt-8 rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-center">
          <h2 className="text-xl font-bold">
            That was the last one — all eleven challenges complete!
          </h2>
          <p className="mt-1 text-zinc-700">
            Your results are below. Replay any challenge to beat your score.
          </p>
        </section>
      )}

      <PastChallenges attempts={past} />
    </div>
  );
}
