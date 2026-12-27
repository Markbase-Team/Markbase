import { beforeEach, describe, expect, it, vi } from "vitest";
import { UNEXPECTED_ANSWER } from "@markbase/shared/failure";

// POST /api/v1/me/first-vault: the website makes a new account's vault for it.
// The auth gate and the vault are faked; what is checked is what the route does
// with each answer.

type Auth = { ok: true; ownerId: string } | { ok: false; error: string; status: number };
let auth: Auth;
const ensure = vi.fn();
const scopes: string[] = [];

vi.mock("@/lib/agent-auth", async () => {
  const { NextResponse } = await import("next/server");
  return {
    authenticateAgent: vi.fn(async (_req: Request, scope: string) => {
      scopes.push(scope);
      return auth;
    }),
    agentJson: (data: object, status = 200) => NextResponse.json(data, { status }),
    CORS_HEADERS: { "Access-Control-Allow-Origin": "*" },
    preflight: () => new NextResponse(null, { status: 204 }),
  };
});
vi.mock("@markbase/docs/server", () => ({ ensureFirstVault: (id: string) => ensure(id) }));

const record = vi.fn(async () => true);
vi.mock("@markbase/server/analytics/funnel/events-store", () => ({ recordFunnelEvent: (...a: Parameters<typeof record>) => record(...a) }));

const route = await import("../src/app/api/v1/me/first-vault/route");
const post = () => route.POST(new Request("http://x/api/v1/me/first-vault", { method: "POST" }));

beforeEach(() => {
  auth = { ok: true, ownerId: "u1" };
  ensure.mockReset();
  record.mockClear();
});

describe("POST /api/v1/me/first-vault", () => {
  it("makes the caller's vault, and answers the one they have when asked again", async () => {
    const vault = { id: "v1", name: "My Vault" };
    ensure.mockResolvedValueOnce({ vault, created: true }).mockResolvedValueOnce({ vault, created: false });
    const made = await post();
    expect(made.status).toBe(201);
    expect(await made.json()).toEqual({ vault, created: true });
    expect((await post()).status).toBe(200);
    expect(ensure).toHaveBeenCalledWith("u1");
    expect(scopes.at(-1)).toBe("write");
    // Told to the onboarding funnel once: when it was made.
    expect(record.mock.calls).toEqual([["u1", { name: "vault.provision", source: "web", props: {} }]]);
  });

  it("refuses a caller the gate refuses", async () => {
    auth = { ok: false, error: "Sign in first.", status: 401 };
    const res = await post();
    expect(res.status).toBe(401);
    expect(ensure).not.toHaveBeenCalled();
  });

  it("answers a failure with the shared sentence, and the CORS preflight", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    ensure.mockRejectedValueOnce(new Error("no database"));
    const res = await post();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(route.OPTIONS().status).toBe(204);
    error.mockRestore();
  });
});
