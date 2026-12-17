"use client";

import Link from "next/link";
import {
  NAUGHTY_LIST,
  NICE_LIST,
  type ChallengeDay,
} from "@/lib/challenges";
import { formatDuration } from "@/lib/scoring";
import DaySession from "@/components/DaySession";

export default function ChallengeView({
  day,
  eyebrow,
  backHref,
  backLabel,
}: {
  day: ChallengeDay;
  /** Small label above the header, e.g. "Today's challenge". */
  eyebrow?: string;
  backHref?: string;
  backLabel?: string;
}) {
  // The prompt shown here is the base prompt; at session creation the
  // server substitutes the list/cookie placeholders and appends a
  // greet-first instruction (see lib/challenges.ts buildSystemPrompt).
  const shownPrompt = day.systemPrompt
    .replaceAll("{{nice_list}}", NICE_LIST.join(", "))
    .replaceAll("{{naughty_list}}", NAUGHTY_LIST.join(", "))
    .replaceAll("{{santas_favorite_cookie}}", "〈secret — picked per attempt〉");

  return (
    <div className="space-y-6">
      {backHref && (
        <Link
          href={backHref}
          className="text-sm font-semibold text-red-700 hover:underline"
        >
          {backLabel ?? "← Back"}
        </Link>
      )}

      <header>
        <p className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
          {eyebrow ?? `Day ${day.day}`} · {day.date} ·{" "}
          {formatDuration(day.durationSeconds)} · {day.character}
        </p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight">
          {day.title}
        </h1>
        <p className="mt-2 text-lg text-zinc-700">{day.description}</p>
        <p className="mt-2 text-sm text-zinc-600">{day.scoreExplanation}</p>
      </header>

      <DaySession key={day.day} day={day} />

      <details className="rounded-xl border border-zinc-200 bg-white p-4">
        <summary className="cursor-pointer font-semibold">
          The character&apos;s system prompt (shown for transparency)
        </summary>
        <pre className="mt-3 whitespace-pre-wrap text-sm text-zinc-700">
          {shownPrompt}
        </pre>
        <p className="mt-2 text-xs text-zinc-500">
          Voice: {day.voice} · Model: gemini-live-duplex-1 · The server also
          appends a short greet-first instruction at session creation.
        </p>
      </details>
    </div>
  );
}
