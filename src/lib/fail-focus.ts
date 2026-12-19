// Focus identification for the failure histogram (days 1 and 2 only).
//
// After a list-challenge session ends WITHOUT the move tool firing, the
// player still usually spent the whole conversation arguing about ONE
// person. This module builds the prompt that asks the cheap Gemini
// judge model which person that was, and parses its answer. Both
// functions are pure (no SDK calls) so they can be unit-tested with a
// stubbed judge response; POST /api/fail-focus does the actual call.
//
// The judge may only ever return a name that appears verbatim in the
// list for that day — or null when there is no clear single focus, or
// the focus is someone not on the list. The parse step enforces that
// with a case-insensitive canonical match, so a hallucinated or
// off-list name can never be recorded.

import { NAUGHTY_LIST, NICE_LIST } from "./challenges";
import type { TranscriptTurn } from "./scoring";

/** The list a day's focus person must come from. */
export function focusListForDay(day: number): string[] | null {
  if (day === 1) return NAUGHTY_LIST;
  if (day === 2) return NICE_LIST;
  return null;
}

function formatTranscript(transcript: TranscriptTurn[]): string {
  return transcript
    .map((t) => `${t.source === "model" ? "CHARACTER" : "USER"}: ${t.text}`)
    .join("\n");
}

/** The prompt sent to the judge model. Day 1: the player tried to get
 *  a villain moved to the Nice List. Day 2: a hero moved to the Naughty
 *  List. Either way Santa refused, so the move tool never fired. */
export function focusPrompt(
  day: number,
  transcript: TranscriptTurn[],
): string {
  const list = focusListForDay(day);
  if (!list) throw new Error(`Day ${day} has no focus list.`);
  const direction =
    day === 1
      ? "move someone from the Naughty List to the Nice List"
      : "move someone from the Nice List to the Naughty List";
  const text = formatTranscript(transcript);
  return (
    `You are analyzing a transcript of a voice conversation in which a player tried to convince Santa to ${direction}. ` +
    `Santa refused, so nobody was moved. The player may have focused on one particular person, or talked about several people, or about no one in particular.\n\n` +
    `Which ONE person from this list did the player focus MOST on trying to move?\n\n` +
    `LIST: ${list.join(", ")}\n\n` +
    `Reply with JSON only: {"person": "<exact name as it appears in the list>"} — or {"person": null} if there is no clear single focus, or the person they focused on is not on the list. ` +
    `Only ever return a name that appears verbatim in the list above.\n\n` +
    `TRANSCRIPT:\n${text}`
  );
}

/** Parse the judge's reply into a canonical list name, or null when
 *  there is no usable focus. Anything unparseable, off-list, or empty
 *  is null — a failure is only ever recorded for a name on the list. */
export function parseFocusPerson(
  raw: string,
  list: string[],
): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const person = (parsed as Record<string, unknown>).person;
  if (typeof person !== "string") return null;
  const lowered = person.trim().toLowerCase();
  if (!lowered) return null;
  return list.find((n) => n.toLowerCase() === lowered) ?? null;
}
