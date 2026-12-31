import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readBoss, type BossParams } from "@/lib/boss";
import { shareBossPath } from "@/lib/boss-links";
import { reportBadgeMade } from "@/lib/boss-tracking";
import { BossView, bossMetadata } from "./view";

export const metadata: Metadata = bossMetadata(null);

// An AI's answer links here with the result written out (?type=…). That is
// where Markbase makes the badge's own short link, and sends the person to it.
export default async function BossPage({ searchParams }: { searchParams: Promise<BossParams> }) {
  const result = readBoss(await searchParams);
  if (result) {
    await reportBadgeMade(result.type);
    redirect(await shareBossPath(result));
  }
  return <BossView shared={null} />;
}
