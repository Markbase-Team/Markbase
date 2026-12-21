import { isFreshAccount, parseSource } from "@markbase/shared/analytics/funnel/signup-source";
import { isPartnerId, partnerOfUtm, PARTNERS, type MePartner, type PartnerId } from "@markbase/shared/partners";
import { supabase } from "./supabase";

// The one reader and writer of public.partner_signups. See @markbase/shared/partners.
//
// Both sign-up doors call `recordPartnerSignup`: the OAuth callback and
// POST /api/signup-source, with the sign-up source cookie the browser carries,
// whose utm_source names the partner.

export interface PartnerSignupRow {
  user_id: string;
  partner: PartnerId;
}

/** As much of the database as this needs, so a test can hand in a stub. */
export interface PartnerStore {
  insert(row: PartnerSignupRow): Promise<{ error: { code?: string; message: string } | null }>;
  partnerOf(userId: string): Promise<{ partner: string | null; error: { message: string } | null }>;
}

const tableStore: PartnerStore = {
  insert: async (row) => {
    const { error } = await supabase.from("partner_signups").insert(row);
    return { error };
  },
  partnerOf: async (userId) => {
    const { data, error } = await supabase
      .from("partner_signups")
      .select("partner")
      .eq("user_id", userId)
      .maybeSingle<{ partner: string }>();
    return { partner: data?.partner ?? null, error };
  },
};

export type PartnerOutcome = "recorded" | "no-partner" | "not-new" | "already" | "failed";

/**
 * Mark a just-created account as the partner's, once. Nothing happens when
 * the source cookie names no partner, for an account older than the fresh
 * window (a log-in, not a sign-up), or when the account is already marked. A database failure is
 * reported, never thrown: the account exists either way.
 */
export async function recordPartnerSignup(
  user: { id: string; created_at?: string },
  sourceCookie: string | null | undefined,
  now: Date = new Date(),
  store: PartnerStore = tableStore
): Promise<PartnerOutcome> {
  const partner = partnerOfUtm(parseSource(sourceCookie)?.utm_source);
  if (!partner) return "no-partner";
  if (!isFreshAccount(user.created_at, now)) return "not-new";
  const { error } = await store.insert({ user_id: user.id, partner });
  if (!error) return "recorded";
  // 23505: the primary key. The first partner an account came from stands.
  if (error.code === "23505") return "already";
  console.warn(`[partners] could not mark ${user.id} as ${partner}: ${error.message}`);
  return "failed";
}

/**
 * The partner this account came from and what it gets, for the banner and,
 * later, the sync engine's file cap. A database that does not answer reads as
 * no partner: the perk shows late rather than to the wrong person.
 */
export async function partnerFor(userId: string, store: PartnerStore = tableStore): Promise<MePartner> {
  const { partner, error } = await store.partnerOf(userId);
  if (error) console.error("[partners] partner_signups:", error.message);
  if (error || !isPartnerId(partner)) return { partner: null, requestAllowance: null };
  return { partner, requestAllowance: PARTNERS[partner].requestAllowance };
}
