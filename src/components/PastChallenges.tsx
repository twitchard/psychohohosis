"use client";

import Link from "next/link";
import { getChallenge } from "@/lib/challenges";
import type { AttemptSummary } from "@/lib/history";

/** Completed challenges and their results. Renders nothing until at
 *  least one attempt exists — history is what makes this section appear. */
export default function PastChallenges({
  attempts,
}: {
  /** Most recent attempt per completed day, newest first. */
  attempts: AttemptSummary[];
}) {
  if (attempts.length === 0) return null;

  return (
    <section className="mt-12">
      <h2 className="text-2xl font-bold">Past challenges</h2>
      <p className="mt-1 text-sm text-zinc-500">
        Your completed challenges and results — stored in this browser only.
      </p>
      <ol className="mt-4 space-y-3">
        {attempts.map((a) => {
          const day = getChallenge(a.day);
          return (
            <li
              key={`${a.day}-${a.dateISO}`}
              className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-bold">
                  <span className="text-red-700">Day {a.day}</span> ·{" "}
                  {a.title ?? day?.title ?? "Challenge"}
                </h3>
                <span className="text-xs text-zinc-500">
                  {new Date(a.dateISO).toLocaleString()}
                </span>
              </div>
              <p className="mt-1 text-zinc-700">{a.outcome}</p>
              {a.detail && (
                <p className="mt-1 text-sm text-zinc-600">{a.detail}</p>
              )}
              {a.scoreText && (
                <p className="mt-1 text-sm">
                  {a.scoreLabel ?? "Score"}: <strong>{a.scoreText}</strong>
                </p>
              )}
              <Link
                href={`/day/${a.day}`}
                className="mt-2 inline-block text-sm font-semibold text-red-700 hover:underline"
              >
                Replay Day {a.day} →
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
