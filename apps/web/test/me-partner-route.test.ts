import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /api/v1/me/partner: the partner that sent the caller. The auth gate and
// the reader are faked; what is checked is what the route answers.

type Auth = { ok: true; ownerId: string } | { ok: false; error: string; status: number };
let auth: Auth = { ok: true, ownerId: "u1" };
const partnerFor = vi.fn(async (_id: string) => ({ partner: "hirey", requestAllowance: 5000 }));
const scopes: string[] = [];

vi.mock("@/lib/agent-auth", async () => {
  const { NextResponse } = await import("next/server");
  return {
    authenticateAgent: vi.fn(async (_req: Request, scope: string) => {
      scopes.push(scope);
      return auth;
    }),
    agentJson: (data: object, status = 200) => NextResponse.json(data, { status }),
    preflight: () => new NextResponse(null, { status: 204 }),
  };
});
vi.mock("@markbase/server/partners", () => ({ partnerFor: (id: string) => partnerFor(id) }));

const route = await import("../src/app/api/v1/me/partner/route");

beforeEach(() => {
  auth = { ok: true, ownerId: "u1" };
  partnerFor.mockClear();
});

describe("GET /api/v1/me/partner", () => {
  it("answers the caller's partner", async () => {
    const res = await route.GET(new Request("http://x/api/v1/me/partner"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ partner: "hirey", requestAllowance: 5000 });
    expect(partnerFor).toHaveBeenCalledWith("u1");
    expect(scopes.at(-1)).toBe("read");
  });

  it("refuses a caller the gate refuses", async () => {
    auth = { ok: false, error: "Sign in first.", status: 401 };
    const res = await route.GET(new Request("http://x/api/v1/me/partner"));
    expect(res.status).toBe(401);
    expect(partnerFor).not.toHaveBeenCalled();
  });

  it("answers a preflight", () => {
    expect(route.OPTIONS().status).toBe(204);
  });
});
