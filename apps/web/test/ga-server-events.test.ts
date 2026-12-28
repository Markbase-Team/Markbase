import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The server reports a new account (sign_up) and an agent connecting
// (connect_agent) to Google Analytics, from the four routes where those
// happen, against the browser's own GA visitor. Everything else these routes
// do is faked; what is checked is what reaches GA, and only after the response.

type User = { id: string; email?: string; created_at?: string; app_metadata?: { provider?: string } };

const ga = {
  visitors: [] as { cookie: string | undefined; userId: string }[],
  signUps: [] as { userId: string; method: string }[],
  connects: [] as { userId: string; via: string; agent?: string }[],
};
vi.mock("@markbase/server/analytics/ga", () => ({
  gaVisitor: (cookies: { get(n: string): { value: string } | undefined }, userId: string) => {
    ga.visitors.push({ cookie: cookies.get("_ga")?.value, userId });
    return { clientId: "c", sessionId: null, userId };
  },
  reportSignUp: async (v: { userId: string }, method: string) => void ga.signUps.push({ userId: v.userId, method }),
  reportAgentConnect: async (v: { userId: string }, via: string, agent?: string) =>
    void ga.connects.push({ userId: v.userId, via, ...(agent ? { agent } : {}) }),
}));

// After the response: held here, so a test can see nothing went before it.
const later: (() => Promise<unknown>)[] = [];
vi.mock("@/lib/after-response", () => ({ afterResponse: (work: () => Promise<unknown>) => void later.push(work) }));
async function runLater() {
  for (const work of later.splice(0)) await work();
}

// The cookie jar next/headers would give.
let jarValues: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name in jarValues ? { name, value: jarValues[name] } : undefined),
    delete: vi.fn(),
  }),
}));

let currentUser: User | null = null;
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => currentUser }));

let signedUp = true;
vi.mock("@markbase/server/analytics/funnel/signup", () => ({ recordSignUp: async () => signedUp }));
vi.mock("@markbase/server/analytics/funnel/signup-source-store", () => ({ recordSignupSource: async () => "recorded" }));
vi.mock("@markbase/server/partners", () => ({ recordPartnerSignup: async () => undefined }));
vi.mock("@markbase/server/analytics/funnel/events-store", () => ({ recordFunnelEvent: async () => undefined }));
vi.mock("@/lib/funnels", () => ({ signupSource: () => "web" }));

// The Google sign-in callback's Supabase client.
let exchanged: User | null = null;
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      exchangeCodeForSession: async () => ({ data: { user: exchanged }, error: null }),
      verifyOtp: async () => ({ data: { user: exchanged }, error: null }),
    },
  }),
}));

// The connector approval's checks and key.
vi.mock("@markbase/server/api-keys", async (original) => ({
  ...(await original<typeof import("@markbase/server/api-keys")>()),
  createApiKey: async () => ({ apiKey: { id: "k1" }, token: "mb_token" }),
  listApiKeys: async () => [],
}));
vi.mock("@markbase/server/mcp-oauth", () => ({
  checkAuthorize: () => ({ ok: true, client: { name: "Claude" }, clientId: "cid", redirectUri: "https://claude.ai/cb", challenge: "ch" }),
  sealCode: () => "sealed",
}));
vi.mock("@markbase/docs/server", () => ({ ensureFirstVault: async () => ({ created: false }) }));
vi.mock("@/lib/mcp-oauth", () => ({ oauthSecret: () => "secret" }));
vi.mock("@/lib/instance-url", () => ({ instanceUrl: async () => "https://markbase.so" }));

const callback = await import("../src/app/auth/callback/route");
const signupSourceRoute = await import("../src/app/api/signup-source/route");
const approve = await import("../src/app/oauth/authorize/approve/route");
const apiKeys = await import("../src/app/api/admin/api-keys/route");

beforeEach(() => {
  ga.visitors.length = 0;
  ga.signUps.length = 0;
  ga.connects.length = 0;
  later.length = 0;
  jarValues = { _ga: "GA1.1.111.222" };
  currentUser = { id: "u1", email: "a@b.c", app_metadata: { provider: "email" } };
  exchanged = { id: "u1", app_metadata: { provider: "google" } };
  signedUp = true;
});

describe("GET /auth/callback", () => {
  const signIn = () =>
    callback.GET(new NextRequest("https://markbase.so/auth/callback?code=abc&next=/dashboard", { headers: { cookie: "_ga=GA1.1.111.222" } }));

  it("reports a new account's sign_up, with how, against the browser's visitor, after the response", async () => {
    const res = await signIn();
    expect(res.status).toBe(307);
    expect(ga.signUps).toEqual([]);
    await runLater();
    expect(ga.visitors).toEqual([{ cookie: "GA1.1.111.222", userId: "u1" }]);
    expect(ga.signUps).toEqual([{ userId: "u1", method: "google" }]);
  });

  it("says unknown when the account has no provider", async () => {
    exchanged = { id: "u2" };
    await signIn();
    await runLater();
    expect(ga.signUps).toEqual([{ userId: "u2", method: "unknown" }]);
  });

  it("reports nothing when an older account signs in", async () => {
    signedUp = false;
    await signIn();
    await runLater();
    expect(ga.signUps).toEqual([]);
  });
});

describe("POST /api/signup-source", () => {
  const post = () => signupSourceRoute.POST(new Request("https://markbase.so/api/signup-source", { method: "POST" }));

  it("reports a new account's sign_up against the browser's visitor, after the response", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(ga.signUps).toEqual([]);
    await runLater();
    expect(ga.visitors).toEqual([{ cookie: "GA1.1.111.222", userId: "u1" }]);
    expect(ga.signUps).toEqual([{ userId: "u1", method: "email" }]);
  });

  it("says email when the account has no provider", async () => {
    currentUser = { id: "u3" };
    await post();
    await runLater();
    expect(ga.signUps).toEqual([{ userId: "u3", method: "email" }]);
  });

  it("reports nothing for an account that is not new", async () => {
    signedUp = false;
    await post();
    await runLater();
    expect(ga.signUps).toEqual([]);
  });
});

describe("POST /oauth/authorize/approve", () => {
  const decide = (decision: string) => {
    const form = new FormData();
    form.set("decision", decision);
    return approve.POST(new Request("https://markbase.so/oauth/authorize/approve", { method: "POST", body: form, headers: { "sec-fetch-site": "same-origin" } }));
  };

  it("reports connect_agent with the connector's name once the person allows it", async () => {
    const res = await decide("allow");
    expect(res.status).toBe(303);
    expect(ga.connects).toEqual([]);
    await runLater();
    expect(ga.visitors).toEqual([{ cookie: "GA1.1.111.222", userId: "u1" }]);
    expect(ga.connects).toEqual([{ userId: "u1", via: "connector", agent: "Claude" }]);
  });

  it("reports nothing when the person denies it", async () => {
    await decide("deny");
    await runLater();
    expect(ga.connects).toEqual([]);
  });
});

describe("POST /api/admin/api-keys", () => {
  it("reports connect_agent for a key made in the dashboard", async () => {
    const res = await apiKeys.POST(new Request("https://markbase.so/api/admin/api-keys", { method: "POST", body: JSON.stringify({ name: "My agent" }) }));
    expect(res.status).toBe(201);
    expect(ga.connects).toEqual([]);
    await runLater();
    expect(ga.connects).toEqual([{ userId: "u1", via: "api_key" }]);
  });
});
