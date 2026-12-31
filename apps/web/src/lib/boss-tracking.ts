import { cookies, headers } from "next/headers";
import { bossBadgeMade } from "./boss-events";
import { gaVisitor, sendGaEvent } from "@markbase/server/analytics/ga";
import { afterResponse } from "./after-response";
import type { BossType } from "./boss";

// How many people finish /boss: they copy the prompt, open an AI, and come
// back on the link it wrote. The page reports the first two (copy.tsx). The
// link redirects before any page shows, so the server reports the third.

/** Marks a browser whose own runs are not counted: /boss/mine sets it. */
export const MINE_COOKIE = "markbase_boss_mine";

/** Whether this browser asked for its runs not to be counted. */
export async function isMine(): Promise<boolean> {
  return (await cookies()).has(MINE_COOKIE);
}

/**
 * Report that someone opened the link their AI wrote. Only a browser going to
 * the page counts: an app that reads the link for a preview, or an AI that
 * checks it, has made no badge.
 */
export async function reportBadgeMade(type: BossType): Promise<void> {
  if ((await headers()).get("sec-fetch-mode") !== "navigate" || (await isMine())) return;
  // Read here: a page may not read cookies once its response has gone.
  const visitor = gaVisitor(await cookies(), null);
  const { name, params } = bossBadgeMade(type);
  afterResponse(() => sendGaEvent(visitor, name, params));
}
