import { MAX_ASSET_BYTES } from "./docs/asset-upload";
import { DREAM_CREDIT_DAYS } from "./docs/dream";
import { FREE_LIMITS } from "./limits";
import type { AccountPlan } from "./plans";

// The plans people are shown: the landing page and the pricing page draw them,
// and the site's structured data lists them. The free one's numbers are the
// limits the server holds an account to (limits.ts), so the page cannot promise
// something else. Where the page is, for a sentence that sends people to it:
// PRICING_URL in limits.ts.
//
// Nobody can pay online yet: whoever wants a paid plan writes to us, and we
// turn on the `higher-limits` flag for their account. Pro and Team also get a
// row in public.user_plans (./plans), which gives them their dreams.

export interface PricingPlan {
  name: string;
  /** US dollars a month, for one account. */
  price: number;
  /** The price is for each person, and not for the account. */
  perPerson?: true;
  /** Who it is for, in a few words. */
  summary: string;
  /** The plan this one adds to. */
  adds?: string;
  /** What is in it, a few words each. */
  includes: string[];
}

const documents = FREE_LIMITS.documents.toLocaleString("en-US");
const megabytes = (bytes: number) => `${bytes / (1024 * 1024)} MB`;

export const FREE_PLAN: PricingPlan = {
  name: "Free",
  price: 0,
  summary: "For you and your agents",
  includes: [
    `${documents} documents`,
    `${megabytes(FREE_LIMITS.storageBytes)} of images and files`,
    "WYSIWYG markdown editor",
    "Web, Mac app and CLI",
    "Any agent, over MCP",
    "Comments and history",
    "Sharing and publishing",
  ],
};

/** What the `higher-limits` flag lifts, and no more. */
export const PLATFORM_PLAN: PricingPlan = {
  name: "Platform",
  price: 4,
  summary: "For bigger vaults",
  adds: "Free",
  includes: [
    "Unlimited documents",
    "Unlimited images and files",
    `Files up to ${megabytes(MAX_ASSET_BYTES)} each`,
    "Documents of any length",
    "Unlimited API requests",
  ],
};

/** What anyone can have today, in the order shown. */
export const PRICING_PLANS = [FREE_PLAN, PLATFORM_PLAN];

/**
 * How many new or changed documents dreams read in a month. Pro's are the
 * account's; Team's are for each person, in one pool the team shares.
 */
export const DREAMED_A_MONTH = { pro: 200, team: 300 } as const;

/** The fewest people a Team plan is for: a smaller team pays for this many. */
export const TEAM_MIN_PEOPLE = 2;

/** The documents that dreams read in a month for an account with this plan: what the server holds it to. */
export function dreamedAMonth({ plan, people }: Pick<AccountPlan, "plan" | "people">): number {
  if (plan === "team") return DREAMED_A_MONTH.team * Math.max(people, TEAM_MIN_PEOPLE);
  return plan === "pro" ? DREAMED_A_MONTH.pro : 0;
}

/**
 * The plans with dreams, for whoever has them (dreamsOnFor in
 * @markbase/docs/server). `credit`: the dollars an account is given once.
 */
export function plansWithDreams(credit: number): PricingPlan[] {
  const [held, ...rest] = FREE_PLAN.includes;
  return [
    { ...FREE_PLAN, includes: [held, `$${credit} of dreams to try`, ...rest] },
    PLATFORM_PLAN,
    {
      name: "Pro",
      price: 15,
      summary: "For docs that stay up to date",
      adds: PLATFORM_PLAN.name,
      includes: [`${DREAMED_A_MONTH.pro} dreamed docs a month`, "Clear pages with sources", "Out-of-date facts marked"],
    },
    {
      name: "Team",
      price: 20,
      perPerson: true,
      summary: "For sharing what you know",
      adds: "Pro",
      includes: [
        `Team vaults, from ${TEAM_MIN_PEOPLE} people`,
        "Private files for each person",
        `${DREAMED_A_MONTH.team} dreamed docs a month per person`,
        "One bill",
        "Free viewers",
      ],
    },
  ];
}

/** What differs between the plans with dreams, a row each: a cell for each plan, in their order. */
export function planComparison(credit: number): { label: string; cells: (string | boolean)[] }[] {
  return [
    { label: "Documents", cells: [documents, "Unlimited", "Unlimited", "Unlimited"] },
    { label: "Images and files", cells: [megabytes(FREE_LIMITS.storageBytes), "Unlimited", "Unlimited", "Unlimited"] },
    { label: "Largest file", cells: [megabytes(FREE_LIMITS.fileBytes), ...Array<string>(3).fill(megabytes(MAX_ASSET_BYTES))] },
    { label: "Dreamed docs", cells: [`$${credit}, for ${DREAM_CREDIT_DAYS} days`, false, `${DREAMED_A_MONTH.pro} a month`, `${DREAMED_A_MONTH.team} a month per person`] },
    { label: "Team vaults", cells: [false, false, false, `From ${TEAM_MIN_PEOPLE} people`] },
    { label: "Private files for each person", cells: [false, false, false, true] },
    { label: "One bill for everyone", cells: [false, false, false, true] },
    { label: "WYSIWYG markdown editor", cells: [true, true, true, true] },
    { label: "Any agent, over MCP", cells: [true, true, true, true] },
    { label: "Comments and history", cells: [true, true, true, true] },
    { label: "Sharing and publishing", cells: [true, true, true, true] },
  ];
}

/** The plans in a line, under the word Pricing. */
export const PRICING_LINE = `Free for up to ${documents} documents. $${PLATFORM_PLAN.price} a month when you need more.`;
