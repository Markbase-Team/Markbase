import { randomInt } from "node:crypto";
import { GA_MEASUREMENT_ID } from "@markbase/shared/analytics/ga";

// Google Analytics events sent from the server, through GA4's Measurement
// Protocol: the moments that matter most (a new account, an agent connected),
// recorded where an ad blocker, a privacy browser or a page that leaves at
// once cannot lose them. The page sent the sign-up before, and GA heard about
// 17 of 27 in the fortnight to 2026-12-24.
//
// The event is tied to the visitor GA already knows from the page, through
// the browser's own `_ga` cookies, so it keeps the visit's channel (hirey,
// google…). A browser that never loaded GA has no such cookie: the event is
// still counted, under a visitor made up for it. `user_id` is the account's
// id (never an email), so GA can join one person's visits.
//
// It does nothing without GA_API_SECRET (a Measurement Protocol secret, made
// under the property's data stream), so the dev server and a self-hosted copy
// report nothing.

/** Where Measurement Protocol events go. */
export const GA_COLLECT_URL = "https://www.google-analytics.com/mp/collect";

/** How long a send may take before it is given up: analytics never holds a request. */
const SEND_TIMEOUT_MS = 2000;

/** Reads a cookie by name from the request: `req.cookies` or `cookies()` both fit. */
export interface CookieReader {
  get(name: string): { value: string } | undefined;
}

/** Who GA should count the event against: the browser's visitor and visit, and the account. */
export interface GaVisitor {
  clientId: string;
  sessionId: string | null;
  /** Null for a visitor with no account. */
  userId: string | null;
}

/** The visitor id in a `_ga` cookie (`GA1.1.<random>.<seconds>`), or null. */
export function clientIdFromCookie(value: string | undefined): string | null {
  const match = /^GA\d\.\d+\.(\d+\.\d+)$/.exec(value ?? "");
  return match ? match[1] : null;
}

/**
 * The visit id in a `_ga_<stream>` cookie, or null. gtag.js writes two shapes:
 * `GS1.1.<session>.<count>…` and, since 2025, `GS2.1.s<session>$o<count>…`.
 */
export function sessionIdFromCookie(value: string | undefined): string | null {
  const match = /^GS\d\.\d+\.s?(\d+)[.$]/.exec(value ?? "");
  return match ? match[1] : null;
}

/** A visitor id in GA's own shape, for a browser that has none. */
function madeUpClientId(now: Date): string {
  return `${randomInt(1, 2 ** 31 - 1)}.${Math.floor(now.getTime() / 1000)}`;
}

/** The GA visitor behind a request, for the account `userId`, or null when there is none. */
export function gaVisitor(cookies: CookieReader, userId: string | null, now: Date = new Date()): GaVisitor {
  const stream = GA_MEASUREMENT_ID.replace(/^G-/, "");
  return {
    clientId: clientIdFromCookie(cookies.get("_ga")?.value) ?? madeUpClientId(now),
    sessionId: sessionIdFromCookie(cookies.get(`_ga_${stream}`)?.value),
    userId,
  };
}

/** Send one event to GA from the server. Never throws, and does nothing without GA_API_SECRET. */
export async function sendGaEvent(visitor: GaVisitor, name: string, params: Record<string, string> = {}): Promise<void> {
  const secret = process.env.GA_API_SECRET?.trim();
  if (!secret) return;
  const url = `${GA_COLLECT_URL}?measurement_id=${GA_MEASUREMENT_ID}&api_secret=${encodeURIComponent(secret)}`;
  // engagement_time_msec makes it count as activity; session_id puts it in the visit.
  const eventParams: Record<string, string | number> = { ...params, engagement_time_msec: 1 };
  if (visitor.sessionId) eventParams.session_id = visitor.sessionId;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_id: visitor.clientId, ...(visitor.userId ? { user_id: visitor.userId } : {}), events: [{ name, params: eventParams }] }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (error) {
    // A missed analytics event is not an error anyone acts on.
    console.warn(`[ga] ${name} not sent: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Report a new account (GA's recommended sign_up event), with how it signed up. */
export function reportSignUp(visitor: GaVisitor, method: string): Promise<void> {
  return sendGaEvent(visitor, "sign_up", { method });
}

/** How an agent got its key: approving a connector (Claude, ChatGPT…) or a key made in the dashboard. */
export type AgentConnectVia = "connector" | "api_key";

/** Report an agent connected to the account (connect_agent): the moment Markbase becomes useful. */
export function reportAgentConnect(visitor: GaVisitor, via: AgentConnectVia, agent?: string): Promise<void> {
  return sendGaEvent(visitor, "connect_agent", agent ? { via, agent: agent.slice(0, 40) } : { via });
}
