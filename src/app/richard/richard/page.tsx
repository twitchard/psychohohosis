"use client";

import { useState } from "react";
import { CHALLENGES, getChallenge } from "@/lib/challenges";
import ChallengeView from "@/components/ChallengeView";

/**
 * Tester view (not linked from anywhere public). Almost identical to the
 * public challenge view — same wordmark, face, teaser, Start button and
 * kebab menu — except the tester can move through all eleven challenges
 * in any order: no date gates, no sequence, no completion rules.
 * Attempts made here are not recorded, so testing doesn't count as
 * completing a challenge in the public flow.
 */
export default function TesterPage() {
  const [currentDay, setCurrentDay] = useState(1);
  const current = getChallenge(currentDay) ?? CHALLENGES[0];

  const go = (d: number) =>
    setCurrentDay(((d - 1 + CHALLENGES.length) % CHALLENGES.length) + 1);

  return (
    <div>
      <div className="mb-6 flex items-center justify-between gap-2 text-sm">
        <button
          onClick={() => go(currentDay - 1)}
          className="shrink-0 rounded-full border border-zinc-300 px-3 py-1.5 font-semibold hover:bg-white"
        >
          ← Previous
        </button>
        <select
          value={currentDay}
          onChange={(e) => setCurrentDay(Number(e.target.value))}
          aria-label="Challenge"
          className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-2 py-1.5 font-semibold"
        >
          {CHALLENGES.map((c) => (
            <option key={c.day} value={c.day}>
              {c.day} · {c.title}
            </option>
          ))}
        </select>
        <button
          onClick={() => go(currentDay + 1)}
          className="shrink-0 rounded-full border border-zinc-300 px-3 py-1.5 font-semibold hover:bg-white"
        >
          Next →
        </button>
      </div>
      <p className="mb-6 text-center text-xs text-zinc-400">
        Tester view — all challenges unlocked, attempts not recorded.
      </p>

      <ChallengeView day={current} recordAttempt={false} />
    </div>
  );
}
