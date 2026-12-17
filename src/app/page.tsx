"use client";

import { useEffect, useState } from "react";
import { getChallenge } from "@/lib/challenges";
import {
  ATTEMPTS_CHANGED_EVENT,
  latestAttemptPerDay,
  loadAttempts,
  pickCurrentDay,
  todayAdventDay,
  type AttemptSummary,
} from "@/lib/history";
import ChallengeView from "@/components/ChallengeView";
import PastChallenges from "@/components/PastChallenges";

/**
 * The landing page IS the challenge: today's challenge by its Dec 13–24
 * advent date (all 12 are unlocked, so a completed today rolls forward
 * to the next uncompleted day). Past Challenges appears below it only
 * once at least one challenge has been completed.
 */
export default function HomePage() {
  const [todayDay, setTodayDay] = useState(() => todayAdventDay());
  const [currentDay, setCurrentDay] = useState<number | null>(todayDay);
  const [attempts, setAttempts] = useState<AttemptSummary[]>([]);

  // On mount, load history and skip ahead if today's challenge is done.
  // "Today" is the visitor's local date: the server renders with its own
  // clock (e.g. Dec 17 UTC while it is still Dec 16 evening in Chicago),
  // so recompute it client-side here.
  useEffect(() => {
    const localToday = todayAdventDay();
    setTodayDay(localToday);
    const loaded = loadAttempts();
    setAttempts(loaded);
    setCurrentDay(pickCurrentDay(loaded, localToday));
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
    currentDay !== null ? pickCurrentDay(attempts, currentDay) : null;
  const next = nextDay !== null ? getChallenge(nextDay) : undefined;

  return (
    <div>
      {current ? (
        <ChallengeView
          day={current}
          eyebrow={
            currentDay === todayDay ? "Today's challenge" : "Up next"
          }
        />
      ) : (
        <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center">
          <h1 className="text-3xl font-extrabold tracking-tight">
            You&apos;ve completed all twelve days!
          </h1>
          <p className="mt-2 text-zinc-700">
            Every challenge from Dec 13 to Dec 24 is done. Relive a favorite
            below — or run one back and beat your score.
          </p>
        </section>
      )}

      {/* Finished the challenge on this page — offer the next one. */}
      {current && currentCompleted && next && (
        <section className="mt-8 rounded-xl border border-zinc-200 bg-white p-5 shadow-sm">
          <h2 className="text-xl font-bold">
            Done with Day {currentDay} — up next: Day {nextDay} · {next.title}
          </h2>
          <p className="mt-1 text-zinc-700">{next.teaser}</p>
          <button
            onClick={() => setCurrentDay(nextDay)}
            className="mt-3 rounded-full bg-red-700 px-5 py-2 font-semibold text-white hover:bg-red-800"
          >
            Play Day {nextDay} →
          </button>
        </section>
      )}

      {/* Just finished the last remaining day. */}
      {current && currentCompleted && nextDay === null && (
        <section className="mt-8 rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-center">
          <h2 className="text-xl font-bold">
            That was the last one — all twelve days complete!
          </h2>
          <p className="mt-1 text-zinc-700">
            Your results are below. Replay any day to beat your score.
          </p>
        </section>
      )}

      <PastChallenges attempts={past} />
    </div>
  );
}
