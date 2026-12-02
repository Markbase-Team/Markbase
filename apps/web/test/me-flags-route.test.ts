import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /api/v1/me/flags: the flags on for the caller. The auth gate and the
// flag reader are faked; what is checked is what the route answers.

type Auth = { ok: true; ownerId: string } | { ok: false; error: string; status: number };
let auth: Auth = { ok: true, ownerId: "u1" };
const flagsFor = vi.fn(async (_id: string) => ["connections"]);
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
vi.mock("@markbase/server/flags", () => ({ flagsFor: (id: string) => flagsFor(id) }));

const route = await import("../src/app/api/v1/me/flags/route");

beforeEach(() => {
  auth = { ok: true, ownerId: "u1" };
  flagsFor.mockClear();
});

describe("GET /api/v1/me/flags", () => {
  it("answers the caller's flags", async () => {
    const res = await route.GET(new Request("http://x/api/v1/me/flags"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ flags: ["connections"] });
    expect(flagsFor).toHaveBeenCalledWith("u1");
    expect(scopes.at(-1)).toBe("read");
  });

  it("refuses a caller the gate refuses", async () => {
    auth = { ok: false, error: "Sign in first.", status: 401 };
    const res = await route.GET(new Request("http://x/api/v1/me/flags"));
    expect(res.status).toBe(401);
    expect(flagsFor).not.toHaveBeenCalled();
  });

  it("answers a preflight", () => {
    expect(route.OPTIONS().status).toBe(204);
  });
});
