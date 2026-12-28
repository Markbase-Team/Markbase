import { FREE_LIMITS } from "./limits";

// The plans people are shown: the landing page and the pricing page draw them,
// and the site's structured data lists them. The free one's numbers are the
// limits the server holds an account to (limits.ts), so the page cannot promise
// something else. Where the page is, for a sentence that sends people to it:
// PRICING_URL in limits.ts.
//
// Nobody can pay online yet: whoever wants the paid plan writes to us, and we
// turn on the `higher-limits` flag for their account.

export interface PricingPlan {
  name: string;
  /** US dollars a month, for one account. */
  price: number;
  /** Who it is for, in a few words. */
  summary: string;
  /** The plan this one adds to. */
  adds?: string;
  /** What is in it, a few words each. */
  includes: string[];
}

const documents = FREE_LIMITS.documents.toLocaleString("en-US");

export const FREE_PLAN: PricingPlan = {
  name: "Free",
  price: 0,
  summary: "For you and your agents",
  includes: [
    `${documents} documents`,
    `${FREE_LIMITS.storageBytes / (1024 * 1024)} MB of images and files`,
    "Web, Mac app and CLI",
    "Any agent, over MCP",
    "Comments and version history",
    "Sharing and publishing",
  ],
};

export const PLATFORM_PLAN: PricingPlan = {
  name: "Platform",
  price: 4,
  summary: "For bigger vaults",
  adds: "Free",
  includes: [`More than ${documents} documents`],
};

/** In the order they are shown. */
export const PRICING_PLANS = [FREE_PLAN, PLATFORM_PLAN];

/** The plans in a line, under the word Pricing. */
export const PRICING_LINE = `Free for up to ${documents} documents. $${PLATFORM_PLAN.price} a month when you need more.`;
