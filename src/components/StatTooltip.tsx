"use client";

import { useEffect, useRef, useState } from "react";

/** How many of the icon's three bars are filled, by count. 0 is the
 *  common case (no one has done it yet) and reads as an empty chart;
 *  the exact number lives in the popup, the bars give the frequency
 *  at a glance. */
function filledBars(count: number): number {
  if (count <= 0) return 0;
  if (count <= 2) return 1;
  if (count <= 9) return 2;
  return 3;
}

/** A histogram stat behind a little graph icon. Hover (desktop) or tap
 *  (phone) pops up the exact count; the icon's filled bars show how
 *  frequent it is without opening anything. The bars track the SUCCESS
 *  count only; the failure count, when present, is a second line in the
 *  popup, and the total attempt count a third. */
export default function StatTooltip({
  label,
  count,
  name,
  failLabel,
  attemptsLabel,
}: {
  /** The exact count text for the popup, e.g. "rehabilitated by 3 people". */
  label: string;
  /** The raw count, which sets how many bars are filled. */
  count: number;
  /** The list entry this stat belongs to, for the accessible label. */
  name: string;
  /** Optional second popup line, e.g. "3 people have tried and failed". */
  failLabel?: string;
  /** Optional third popup line, e.g. "5 attempts total". */
  attemptsLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);

  // Tap elsewhere, press Escape, or tab away closes the popup (touch has
  // no mouseleave to do it). Hover opens it on desktop; a click opens it
  // too (keyboard/touch) — deliberately not a toggle, because the tap's
  // synthesized mouseenter already opens it and a toggle would close it
  // again in the same gesture.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open ]);

  const filled = filledBars(count);
  // Three ascending bars; filled ones are solid, the rest are outlines.
  const bars = [
    { x: 2, y: 10, h: 5 },
    { x: 7, y: 6, h: 9 },
    { x: 12, y: 2, h: 13 },
  ];

  return (
    <span
      ref={wrapRef}
      className="relative inline-flex align-middle"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={`Statistics for ${name}`}
        aria-expanded={open}
        onClick={() => setOpen(true)}
        onBlur={(e) => {
          if (
            wrapRef.current &&
            !wrapRef.current.contains(e.relatedTarget as Node | null)
          ) {
            setOpen(false);
          }
        }}
        className="inline-flex items-center rounded p-0.5 text-zinc-400 hover:text-zinc-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
      >
        <svg
          viewBox="0 0 16 16"
          className="h-3.5 w-3.5"
          aria-hidden="true"
        >
          {bars.map((b, i) =>
            i < filled ? (
              <rect
                key={b.x}
                x={b.x}
                y={b.y}
                width="3"
                height={b.h}
                fill="currentColor"
              />
            ) : (
              <rect
                key={b.x}
                x={b.x}
                y={b.y}
                width="3"
                height={b.h}
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
              />
            ),
          )}
        </svg>
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute bottom-full left-1/2 z-20 mb-2 -translate-x-1/2 rounded-lg bg-zinc-800 px-2.5 py-1.5 text-xs text-white shadow-lg"
        >
          <span className="block whitespace-nowrap">{label}</span>
          {failLabel && (
            <span className="block whitespace-nowrap text-zinc-300">
              {failLabel}
            </span>
          )}
          {attemptsLabel && (
            <span className="block whitespace-nowrap text-zinc-300">
              {attemptsLabel}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
