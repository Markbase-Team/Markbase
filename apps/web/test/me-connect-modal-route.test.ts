import { beforeEach, describe, expect, it, vi } from "vitest";
import config from "../vitest.config";

// POST /api/v1/me/connect-modal: the onboarding's connect step was shown to
// this account. The auth gate and the metadata write are faked; what is
// checked is what the route does with each answer.

type Auth = { ok: true; ownerId: string } | { ok: false; error: string; status: number };
let auth: Auth = { ok: true, ownerId: "u1" };
const mark = vi.fn();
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
vi.mock("@markbase/docs/server", () => ({ markConnectModalSeen: (id: string) => mark(id) }));

const route = await import("../src/app/api/v1/me/connect-modal/route");

beforeEach(() => {
  auth = { ok: true, ownerId: "u1" };
  mark.mockReset();
});

describe("POST /api/v1/me/connect-modal", () => {
  it("records it for the signed-in account and answers the profile", async () => {
    mark.mockResolvedValueOnce({ connect_modal_seen: true });
    const res = await route.POST(new Request("http://x/api/v1/me/connect-modal", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ connect_modal_seen: true });
    expect(mark).toHaveBeenCalledWith("u1");
    expect(scopes.at(-1)).toBe("write");
  });

  it("refuses a caller the gate refuses", async () => {
    auth = { ok: false, error: "Sign in first.", status: 401 };
    const res = await route.POST(new Request("http://x/api/v1/me/connect-modal", { method: "POST" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Sign in first." });
    expect(mark).not.toHaveBeenCalled();
  });

  it("says why it could not save, for an Error and anything else", async () => {
    mark.mockRejectedValueOnce(new Error("rate limited"));
    let res = await route.POST(new Request("http://x", { method: "POST" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "rate limited" });
    mark.mockRejectedValueOnce("??");
    res = await route.POST(new Request("http://x", { method: "POST" }));
    expect(await res.json()).toEqual({ error: "Could not save." });
  });

  it("answers the CORS preflight", () => {
    expect(route.OPTIONS().status).toBe(204);
  });
});

describe("vitest.config.ts", () => {
  it("measures the web app's source", () => {
    expect(config.test?.coverage).toMatchObject({ provider: "v8", include: ["src/**", "vitest.config.ts"] });
  });
});
