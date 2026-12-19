"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getChallenge } from "@/lib/challenges";
import { getPlayerId, type AttemptSummary } from "@/lib/history";
import { fallbackShareText } from "@/lib/share";

/** Completed challenges, minimal: face, big number, share. Renders nothing
 *  until at least one attempt exists — history is what makes this section
 *  appear. Tapping a row replays that day. */
export default function PastChallenges({
  attempts,
}: {
  /** Most recent attempt per completed day, newest first. */
  attempts: AttemptSummary[];
}) {
  if (attempts.length === 0) return null;

  // This browser's per-challenge attempt counts (server-side, so they
  // survive across visits and count attempts that predate this feature
  // only from when it shipped). Fetched once for the whole list; a
  // failed fetch just leaves the per-row counts hidden.
  const [attemptsByDay, setAttemptsByDay] = useState<Record<
    string,
    number
  > | null>(null);
  useEffect(() => {
    const playerId = getPlayerId();
    if (!playerId) return;
    let cancelled = false;
    fetch(`/api/attempt-counts?playerId=${encodeURIComponent(playerId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.player?.byDay) {
          setAttemptsByDay(data.player.byDay as Record<string, number>);
        }
      })
      .catch(() => {
        // Counts are decorative; ignore fetch failures.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="mt-12">
      <h2 className="text-2xl font-bold">Past challenges</h2>
      <ol className="mt-4 space-y-3">
        {attempts.map((a) => (
          <PastChallengeRow
            key={`${a.day}-${a.dateISO}`}
            attempt={a}
            attemptCount={attemptsByDay?.[String(a.day)] ?? null}
          />
        ))}
      </ol>
    </section>
  );
}

function PastChallengeRow({
  attempt: a,
  attemptCount,
}: {
  attempt: AttemptSummary;
  /** This player's saved attempts on this challenge, or null while
   *  unknown. */
  attemptCount: number | null;
}) {
  const day = getChallenge(a.day);
  const [copied, setCopied] = useState(false);
  // Attempts recorded after the share-story change carry their own
  // story text; older ones fall back to a generic line (no "Day N").
  const shareText =
    a.shareText ??
    fallbackShareText(
      a.title ?? day?.title ?? "Challenge",
      a.outcome,
    );

  const share = async () => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text: shareText });
        return;
      } catch (err) {
        // Dismissing the share sheet is not a failure; anything else
        // falls through to the clipboard.
        if (err instanceof Error && err.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  // The big display: the score itself ("82" from "82 / 100", "12.5",
  // "$50,000"). Win/lose days get a check or a cross instead.
  const over100 = a.scoreText?.match(/^(\S+) \/ 100$/);
  const big = a.scoreText ? (
    over100 ? (
      <>
        <span className="font-hand text-5xl font-bold leading-none">
          {over100[1]}
        </span>
        <span className="ml-1 text-lg text-zinc-500">/ 100</span>
      </>
    ) : (
      <span className="font-hand text-5xl font-bold leading-none">
        {a.scoreText}
      </span>
    )
  ) : (
    <span className="font-hand text-5xl font-bold leading-none">
      {a.won ? "✓" : "✗"}
    </span>
  );

  return (
    <li className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-white p-3 shadow-sm">
      <Link
        href={`/challenge/${a.day}`}
        className="flex min-w-0 flex-1 items-center gap-4"
      >
        {day?.image ? (
          <img
            src={day.image}
            alt=""
            className="h-14 w-14 shrink-0 rounded-full object-cover"
          />
        ) : (
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-zinc-100 font-hand text-2xl font-bold text-zinc-500">
            {a.day}
          </span>
        )}
        <span className="min-w-0">
          <span className="block">{big}</span>
          <span className="mt-1 block truncate text-sm text-zinc-500">
            {a.title ?? day?.title ?? "Challenge"}
          </span>
          {attemptCount !== null && attemptCount > 0 && (
            <span className="mt-0.5 block text-xs text-zinc-400">
              attempted {attemptCount}{" "}
              {attemptCount === 1 ? "time" : "times"}
            </span>
          )}
        </span>
      </Link>
      <button
        onClick={share}
        aria-label={`Share ${a.title ?? day?.title ?? "challenge"} result`}
        className="shrink-0 rounded-full border border-zinc-300 px-3 py-1.5 text-sm font-semibold text-zinc-600 hover:bg-zinc-100"
      >
        {copied ? "Copied!" : "Share"}
      </button>
    </li>
  );
}
