"use client";

import {
  DOLLAR_BUCKET_LABELS,
  FIVE_POINT_BUCKET_LABELS,
  SCORE_BUCKET_LABELS,
  type ScoreHistograms,
} from "@/lib/score-store";
import { formatMoney } from "@/lib/scoring";

/**
 * The universe of scores for one challenge, in the asylum-wall style:
 * small, muted, no chart chrome. Binary challenges get one quiet line;
 * numeric challenges get a row of bars. Renders nothing while the data
 * is loading (or when the fetch failed) and a single quiet line when
 * nobody has played yet — never an empty chart.
 */
export default function ScoreHistogram({
  day,
  data,
}: {
  day: number;
  data: ScoreHistograms | null;
}) {
  if (!data) return null;

  // Binary challenges: how many distinct people have done it.
  if (day === 7 || day === 4 || day === 9 || day === 10) {
    const wins = data.wins[String(day)] ?? 0;
    return (
      <p className="text-center text-sm text-zinc-500">
        {wins <= 0
          ? "No one has done this yet."
          : `${wins} ${wins === 1 ? "person has" : "people have"} done this.`}
      </p>
    );
  }

  const entry = data.scores[String(day)];
  if (!entry || entry.total <= 0) {
    return <p className="text-center text-sm text-zinc-500">No scores yet.</p>;
  }

  const isDollars = day === 8;
  const labels = isDollars
    ? DOLLAR_BUCKET_LABELS
    : day === 11
      ? FIVE_POINT_BUCKET_LABELS
      : SCORE_BUCKET_LABELS;
  const max = Math.max(...entry.buckets, 1);
  const bestLabel =
    entry.best === null
      ? null
      : day === 3
        ? `best ${entry.best.toFixed(1)}%`
        : isDollars
          ? `biggest ${formatMoney(entry.best)}`
          : `best ${entry.best}`;

  return (
    <div className="mx-auto max-w-xs">
      <div className="flex h-12 items-end gap-1">
        {entry.buckets.map((count, i) => (
          <div
            key={i}
            title={`${labels[i]}: ${count} ${count === 1 ? "player" : "players"}`}
            className="flex-1 rounded-t-sm bg-zinc-300"
            style={{ height: `${Math.max(count === 0 ? 4 : 12, (count / max) * 100)}%` }}
          />
        ))}
      </div>
      <div className="mt-1 flex gap-1 text-[10px] text-zinc-400">
        {labels.map((label) => (
          <span key={label} className="flex-1 text-center">
            {label}
          </span>
        ))}
      </div>
      <p className="mt-1 text-center text-sm text-zinc-500">
        {entry.total} {entry.total === 1 ? "player" : "players"}
        {bestLabel ? ` · ${bestLabel}` : ""}
      </p>
    </div>
  );
}
