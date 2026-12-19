"use client";

import { use } from "react";
import { notFound } from "next/navigation";
import { getChallenge } from "@/lib/challenges";
import ChallengeView from "@/components/ChallengeView";

/**
 * Test mode for a challenge: /challenge/[n]/test
 *
 * Renders the same challenge, but the session prompt gains the test
 * instruction (see buildSystemPrompt): when the player asks the character
 * to use one of its tools, the character calls that tool immediately
 * instead of narrating it. This gives a deterministic way to verify the
 * tool-call mechanism for any tool.
 *
 * Test sessions never count: recordAttempt is false (so nothing is
 * recorded in the histograms and the attempt isn't saved as a public
 * attempt), and the date gates are not enforced, so any challenge can
 * be tested at any time. The session is also tagged test=true in the
 * server logs ([session] ... test=true).
 */
export default function ChallengeTestPage({
  params,
}: {
  params: Promise<{ n: string }>;
}) {
  const { n } = use(params);
  const dayNum = Number(n);
  const day = getChallenge(dayNum);

  if (!day || !Number.isInteger(dayNum)) notFound();

  return (
    <div>
      <p className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm font-semibold text-amber-800">
        TEST MODE — the character will call a tool immediately when you ask
        it to. Test sessions are not recorded.
      </p>
      <ChallengeView
        day={day}
        recordAttempt={false}
        enforceGates={false}
        testMode
      />
    </div>
  );
}
