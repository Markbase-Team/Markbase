// Partners: companies that send people to Markbase with a tagged link,
// `https://markbase.so/?utm_source=<partner>` (any page works), and what an
// account that arrived that way gets. Adding a partner is one entry below. A
// partner that posts in several places has a link for each, named after it:
// `utm_source=hirey_x`, `utm_source=hirey_communities`. They are the same
// partner here, and apart in public.signup_sources.
//
// There is no partner cookie of its own: the sign-up source cookie
// (./analytics/funnel/signup-source) already keeps the link's utm_source, and
// a partner's tag wins over any other first visit. When that browser turns
// into a NEW account, the server copies the partner into public.partner_signups
// (@markbase/server/partners). That row is the mark the rest of the product
// reads: the dashboard shows the perk, and the account will be allowed
// `requestAllowance` requests instead of the default, and has
// `extraDreamCredit` more to spend on dreams. An existing account that opens the link gets nothing.

export interface Partner {
  /** The partner's name, as the banner says it. */
  name: string;
  /** How many requests an account from this partner may make, in total. */
  requestAllowance: number;
  /** What an account from this partner gets for dreams on top of everyone's credit, in dollars. */
  extraDreamCredit: number;
}

export const PARTNERS = {
  hirey: { name: "Hirey", requestAllowance: 5000, extraDreamCredit: 25 },
} as const satisfies Record<string, Partner>;

export type PartnerId = keyof typeof PARTNERS;

export function isPartnerId(value: string | null | undefined): value is PartnerId {
  return Object.prototype.hasOwnProperty.call(PARTNERS, value ?? "");
}

/** The partner a utm_source names ("Hirey" and "hirey" alike, and "hirey_x", its link for one place), or null. */
export function partnerOfUtm(utmSource: string | null | undefined): PartnerId | null {
  const id = (utmSource ?? "").trim().toLowerCase().split("_")[0];
  return isPartnerId(id) ? id : null;
}

/** "5,000": how the banner writes an allowance. */
export function formatRequestAllowance(partner: PartnerId): string {
  return PARTNERS[partner].requestAllowance.toLocaleString("en-US");
}

/** What GET /api/v1/me/partner answers. */
export interface MePartner {
  partner: PartnerId | null;
  /** The partner's allowance, or null for an account from no partner. */
  requestAllowance: number | null;
}
