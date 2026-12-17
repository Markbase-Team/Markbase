import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GA_SIGN_UP_COOKIE, GA_SIGN_UP_MAX_AGE } from "@markbase/shared/analytics/ga";

// A new account leaves its sign-up in a cookie for the page to report to Google
// Analytics; a returning one, or a failed record, leaves nothing. Both places
// that record a sign-up do it: the sign-in callback and the email sign-up's
// report.

let fresh = true;
type User = { id: string; app_metadata?: { provider?: string } };
let user: User | null = { id: "u1", app_metadata: { provider: "google" } };
vi.mock("@markbase/server/analytics/funnel/signup", () => ({ recordSignUp: async () => fresh }));
vi.mock("@markbase/server/analytics/funnel/signup-source-store", () => ({ recordSignupSource: async () => "recorded" }));
const recordPartnerSignup = vi.fn(async (_user: User, _cookie: string | undefined) => "recorded");
vi.mock("@markbase/server/partners", () => ({ recordPartnerSignup: (u: User, c: string | undefined) => recordPartnerSignup(u, c) }));
vi.mock("@markbase/server/analytics/funnel/events-store", () => ({ recordFunnelEvent: async () => true }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { exchangeCodeForSession: async () => ({ data: { user }, error: null }) } }),
}));
const jar = { set: vi.fn(), get: vi.fn((_name: string): { value: string } | undefined => undefined), delete: vi.fn() };
vi.mock("next/headers", () => ({ cookies: async () => jar }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => user }));

const { leaveSignUpForAnalytics } = await import("../src/lib/ga-sign-up");
const callback = await import("../src/app/auth/callback/route");
const signupSource = await import("../src/app/api/signup-source/route");

beforeEach(() => {
  fresh = true;
  user = { id: "u1", app_metadata: { provider: "google" } };
  jar.set.mockClear();
});

/** The sign-up cookie a response sets, or undefined. */
const signUpCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith(`${GA_SIGN_UP_COOKIE}=`));

describe("leaveSignUpForAnalytics", () => {
  it("sets a day-long cookie the page can read", () => {
    const set = vi.fn();
    leaveSignUpForAnalytics({ set }, "google", true);
    expect(set).toHaveBeenCalledWith(GA_SIGN_UP_COOKIE, "google", { path: "/", maxAge: GA_SIGN_UP_MAX_AGE, sameSite: "lax", secure: true, httpOnly: false });
  });
});

describe("the sign-in callback", () => {
  const get = (origin: string) => callback.GET(new NextRequest(`${origin}/auth/callback?code=c1&next=/dashboard`));

  it("leaves the sign-up of a new account, by its provider", async () => {
    const cookie = signUpCookie(await get("https://markbase.so"));
    expect(cookie).toMatch(/^mb_ga_sign_up=google;/);
    expect(cookie).toContain("Secure");
    expect(cookie).not.toContain("HttpOnly");
  });

  it("says unknown when the provider is missing, and is not Secure over http", async () => {
    user = { id: "u1" };
    const cookie = signUpCookie(await get("http://localhost:3000"));
    expect(cookie).toMatch(/^mb_ga_sign_up=unknown;/);
    expect(cookie).not.toContain("Secure");
  });

  it("leaves nothing for an account that signed up before", async () => {
    fresh = false;
    expect(signUpCookie(await get("https://markbase.so"))).toBeUndefined();
  });
});

describe("POST /api/signup-source", () => {
  const post = (url = "https://markbase.so/api/signup-source") => signupSource.POST(new Request(url, { method: "POST" }));

  it("leaves the sign-up of a new account", async () => {
    user = { id: "u1", app_metadata: { provider: "email" } };
    await post();
    expect(jar.set).toHaveBeenCalledWith(GA_SIGN_UP_COOKIE, "email", expect.objectContaining({ secure: true }));
  });

  it("calls a sign-up with no provider an email one, and is not Secure over http", async () => {
    user = { id: "u1" };
    await post("http://localhost:3000/api/signup-source?next=/dashboard");
    expect(jar.set).toHaveBeenCalledWith(GA_SIGN_UP_COOKIE, "email", expect.objectContaining({ secure: false }));
  });

  it("leaves nothing for an account that signed up before", async () => {
    fresh = false;
    await post();
    expect(jar.set).not.toHaveBeenCalled();
  });
});

describe("a partner's link", () => {
  it("is handed to the partner mark at both doors, with the source cookie", async () => {
    recordPartnerSignup.mockClear();
    await callback.GET(new NextRequest("https://markbase.so/auth/callback?code=c1&next=/dashboard", { headers: { cookie: "mb_source=tagged" } }));
    expect(recordPartnerSignup).toHaveBeenLastCalledWith(user, "tagged");
    jar.get.mockImplementationOnce(() => ({ value: "tagged-too" }));
    await signupSource.POST(new Request("https://markbase.so/api/signup-source", { method: "POST" }));
    expect(recordPartnerSignup).toHaveBeenLastCalledWith(user, "tagged-too");
  });
});
