"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getChallenge } from "@/lib/challenges";
import {
  ATTEMPTS_CHANGED_EVENT,
  isUnlocked,
  latestAttemptPerDay,
  loadAttempts,
  nextVisibleDay,
  unlockLabel,
  type AttemptSummary,
} from "@/lib/history";
import ChallengeView from "@/components/ChallengeView";
import PastChallenges from "@/components/PastChallenges";

/** One challenge, with a Next challenge step below it. The lock is
 *  decided client-side (the server's clock can already be a day ahead
 *  in UTC), so the next step's action appears once mounted. */
export default function ChallengePage({
  params,
}: {
  params: Promise<{ n: string }>;
}) {
  const { n } = use(params);
  const dayNum = Number(n);
  const day = getChallenge(dayNum);

  // Next visible challenge in sequence order — hidden (archived)
  // challenges are skipped, so challenge 3's Next goes to 5, not 4.
  const nextDay = day !== undefined ? nextVisibleDay(dayNum) : null;
  const next = nextDay !== null ? getChallenge(nextDay) : undefined;

  const [nextLocked, setNextLocked] = useState<boolean | null>(null);
  useEffect(() => {
    if (next) setNextLocked(!isUnlocked(next.day));
  }, [next?.day]);

  // Your attempts, below the lists (and the Next card) — same spot as
  // on the landing page, so the history is in the same place everywhere.
  // Refreshes when a session on this page completes.
  const [attempts, setAttempts] = useState<AttemptSummary[]>([]);
  useEffect(() => {
    setAttempts(loadAttempts());
    const refresh = () => setAttempts(loadAttempts());
    window.addEventListener(ATTEMPTS_CHANGED_EVENT, refresh);
    return () =>
      window.removeEventListener(ATTEMPTS_CHANGED_EVENT, refresh);
  }, []);

  if (!day || !Number.isInteger(dayNum)) notFound();

  return (
    <div>
      <ChallengeView day={day} enforceGates />

      {next && nextDay !== null ? (
        <section className="mt-8 rounded-xl border border-zinc-200 bg-white p-5 shadow-sm">
          <h2 className="text-xl font-bold">Next challenge: {next.title}</h2>
          <p className="mt-1 text-zinc-700">{next.teaser}</p>
          {nextLocked === null ? null : nextLocked ? (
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
      ) : (
        <p className="mt-8 text-center text-sm text-zinc-500">
          That&apos;s the last challenge.
        </p>
      )}

      <PastChallenges attempts={latestAttemptPerDay(attempts)} />
    </div>
  );
}
