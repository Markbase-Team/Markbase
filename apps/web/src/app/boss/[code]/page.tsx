import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { badgeAt, isShortLink, shareBossPath } from "@/lib/boss-links";
import { BossView, bossMetadata } from "../view";

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  // People's own words are on it: it is for whoever has the link, not for search.
  const { code } = await params;
  return { ...bossMetadata(await badgeAt(code), `/boss/${code}`), robots: { index: false } };
}

/**
 * A badge at its own short link. One of the long links people had before leads
 * to its short one, and a link that was cut or mistyped to the page that makes one.
 */
export default async function BadgePage({ params }: Props) {
  const { code } = await params;
  const badge = await badgeAt(code);
  if (!badge) redirect("/boss");
  const path = isShortLink(code) ? `/boss/${code}` : await shareBossPath(badge);
  if (path !== `/boss/${code}`) redirect(path);
  return <BossView shared={badge} path={path} />;
}
