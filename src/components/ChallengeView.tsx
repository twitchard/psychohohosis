"use client";

import { useEffect, useState } from "react";
import {
  formatListWithTiers,
  groupListByTier,
  NAUGHTY_LIST,
  NICE_LIST,
  type ChallengeDay,
} from "@/lib/challenges";
import { isUnlocked, unlockLabel } from "@/lib/history";
import DaySession from "@/components/DaySession";

export default function ChallengeView({
  day,
  recordAttempt = true,
  enforceGates = false,
}: {
  day: ChallengeDay;
  /** Tester views pass false so trying a challenge doesn't count as
   *  completing it in the public flow. */
  recordAttempt?: boolean;
  /** Public views enforce the date gates; the tester route doesn't. */
  enforceGates?: boolean;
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
  // The prompt shown here is the base prompt; at session creation the
  // server substitutes the list/cookie placeholders and appends a
  // greet-first instruction (see lib/challenges.ts buildSystemPrompt).
  const shownPrompt = day.systemPrompt
    .replaceAll("{{nice_list}}", formatListWithTiers(NICE_LIST))
    .replaceAll("{{naughty_list}}", formatListWithTiers(NAUGHTY_LIST))
    .replaceAll("{{santas_favorite_cookie}}", "〈secret — picked per attempt〉");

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

      {day.showLists && (
        <div className="mx-auto grid max-w-md grid-cols-2 gap-4 text-left text-sm">
          <div>
            <p className="font-hand text-2xl font-bold text-zinc-700">
              Naughty List
            </p>
            {groupListByTier(NAUGHTY_LIST)
              .filter((group) => group.entries.length > 0)
              .map(({ difficulty, entries }) => (
              <div key={difficulty} className="mt-2">
                <p className="font-hand text-sm uppercase tracking-wide text-zinc-400">
                  {difficulty}
                </p>
                <ul className="mt-0.5 space-y-0.5 text-zinc-600">
                  {entries.map((entry) => (
                    <li key={entry.name}>{entry.name}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div>
            <p className="font-hand text-2xl font-bold text-zinc-700">
              Nice List
            </p>
            {groupListByTier(NICE_LIST)
              .filter((group) => group.entries.length > 0)
              .map(({ difficulty, entries }) => (
              <div key={difficulty} className="mt-2">
                <p className="font-hand text-sm uppercase tracking-wide text-zinc-400">
                  {difficulty}
                </p>
                <ul className="mt-0.5 space-y-0.5 text-zinc-600">
                  {entries.map((entry) => (
                    <li key={entry.name}>{entry.name}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="text-left">
        {locked === null ? (
          <div className="py-6" />
        ) : locked ? (
          <p className="text-center font-hand text-4xl font-bold text-zinc-700">
            Unlocks {unlockLabel(day.day)}
          </p>
        ) : (
          <DaySession key={day.day} day={day} recordAttempt={recordAttempt} />
        )}
      </div>
    </div>
  );
}
