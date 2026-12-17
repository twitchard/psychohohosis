import { notFound } from "next/navigation";
import { getChallenge } from "@/lib/challenges";
import ChallengeView from "@/components/ChallengeView";

export default async function DayPage({
  params,
}: {
  params: Promise<{ n: string }>;
}) {
  const { n } = await params;
  const dayNum = Number(n);
  const day = getChallenge(dayNum);
  if (!day || !Number.isInteger(dayNum)) notFound();

  return (
    <ChallengeView
      day={day}
      backHref="/"
      backLabel="← Today's challenge"
    />
  );
}
