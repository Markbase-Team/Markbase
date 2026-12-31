import { createHash } from "node:crypto";
import { cache } from "react";
import { logFailure } from "@markbase/shared/failure";
import { supabase } from "@markbase/server/supabase";
import type { BossResult } from "./boss";
import { badgeOfCode, bossCode } from "./boss-code";

// The link a person shares: /boss/<nine characters>. Two quotes do not fit in
// so few, so Markbase keeps the badge (public.boss_badges). One with no quotes
// packs into a code about as short, and is not kept. A packed link
// (boss-code.ts), which is what everyone had before, opens for good, and is
// what a badge has when the database does not answer.

/** Packed codes no longer than this are short enough as they are. */
const SHORT = 14;
/** New badges a day: far more than people make, and an end to what a script can. */
const PER_DAY = 50_000;
/** No packed code has nine characters: base64 of whole bytes never does. */
const ID = /^[0-9A-Za-z]{9}$/;

/** Is this the short link of a kept badge, and not a packed one? */
export const isShortLink = (link: string) => ID.test(link);

const LETTERS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** The nine characters for this code: always the same ones, so that opening a link twice keeps one badge. */
export function badgeId(code: string): string {
  const hash = createHash("sha256").update(code).digest().subarray(0, 9);
  return Array.from(hash, (byte) => LETTERS[byte % 62]).join("");
}

/** Where this badge opens, as short as it can be: the link its owner shares. */
export async function shareBossPath(result: BossResult): Promise<string> {
  const code = bossCode(result);
  if (code.length <= SHORT) return `/boss/${code}`;
  try {
    const id = badgeId(code);
    const { data, error } = await supabase.rpc("keep_boss_badge", { badge_id: id, badge_code: code, per_day: PER_DAY });
    if (error) throw error;
    if (data === true) return `/boss/${id}`;
  } catch (err) {
    logFailure("boss badge", err as Error, "upstream");
  }
  return `/boss/${code}`;
}

/** The badge at /boss/<link>, short or packed, or null when there is none. */
export const badgeAt = cache(async (link: string): Promise<BossResult | null> => {
  if (!isShortLink(link)) return badgeOfCode(link);
  const { data, error } = await supabase.from("boss_badges").select("code").eq("id", link).maybeSingle();
  // Not "no such badge": a preview that asked now would keep the wrong answer.
  if (error) throw new Error(`boss_badges: ${error.message}`);
  return data ? badgeOfCode(String(data.code)) : null;
});
