import { FREE_LIMITS } from "./limits";

// The plans people are shown: the landing page and the pricing page draw them, and the site's
// structured data lists them. The free one's numbers are the limits the server
// holds an account to (limits.ts), so the page cannot promise something else.
// Where the page is, for a sentence that sends people to it: PRICING_URL in
// limits.ts.
//
// Nobody can pay online yet: whoever wants the paid plan writes to us, and we
// turn on the `higher-limits` flag for their account.

export interface PricingPlan {
  name: string;
  /** US dollars a month, for one account. */
  price: number;
  /** Who it is for, in a sentence. */
  summary: string;
  includes: string[];
}

const documents = FREE_LIMITS.documents.toLocaleString("en-US");

export const FREE_PLAN: PricingPlan = {
  name: "Free",
  price: 0,
  summary: "The whole app, for you and your agents.",
  includes: [
    `Up to ${documents} documents`,
    `${FREE_LIMITS.storageBytes / (1024 * 1024)} MB of images and files`,
    "The web app, the Mac app and the CLI",
    "Claude, ChatGPT, Cursor and other agents over MCP",
    "Comments, version history and sharing",
  ],
};

export const PLATFORM_PLAN: PricingPlan = {
  name: "Platform",
  price: 4,
  summary: `For when you have more than ${documents} documents.`,
  includes: [`More than ${documents} documents`, "Everything in Free"],
};

/** In the order they are shown. */
export const PRICING_PLANS = [FREE_PLAN, PLATFORM_PLAN];

/** The plans in a line, under the word Pricing. */
export const PRICING_LINE = `Free for up to ${documents} documents. $${PLATFORM_PLAN.price} a month when you need more.`;
