import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { badgeOfCode } from "@/lib/boss-code";
import { BossView, bossMetadata } from "../view";

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  // People's own words are on it: it is for whoever has the link, not for search.
  return { ...bossMetadata(badgeOfCode((await params).code)), robots: { index: false } };
}

/** A badge at its own short link. A link that was cut short or mistyped leads to the page that makes one. */
export default async function BadgePage({ params }: Props) {
  const badge = badgeOfCode((await params).code);
  if (!badge) redirect("/boss");
  return <BossView shared={badge} />;
}
