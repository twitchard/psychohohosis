import { notFound, redirect } from "next/navigation";
import { getChallenge } from "@/lib/challenges";

/** The old /day/ routes now redirect to /challenge/ so nothing breaks. */
export default async function DayPage({
  params,
}: {
  params: Promise<{ n: string }>;
}) {
  const { n } = await params;
  const dayNum = Number(n);
  if (!getChallenge(dayNum) || !Number.isInteger(dayNum)) notFound();
  redirect(`/challenge/${n}`);
}
