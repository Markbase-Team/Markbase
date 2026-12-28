import { beforeEach, describe, expect, it, vi } from "vitest";

// DELETE /api/v1/me/agents/:agent: the person disconnects an agent, signed in
// or through the desktop app's own key; another agent's key is refused, and
// so is a name that is no agent. The gate and the key store are faked.

type Auth =
  | { ok: true; via: "session"; ownerId: string; email: string | null }
  | { ok: true; via: "api_key"; ownerId: string; key: { name: string } }
  | { ok: false; error: string; status: number };
let auth: Auth = { ok: true, via: "session", ownerId: "u1", email: null };
const disconnectAgent = vi.fn(async (_owner: string, _agent: string) => 2);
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
    CORS_HEADERS: {},
    isThePerson: (a: Extract<Auth, { ok: true }>) => a.via === "session" || a.key.name.startsWith("Markbase Desktop"),
  };
});
vi.mock("@markbase/server/api-keys", () => ({
  disconnectAgent: (owner: string, agent: string) => disconnectAgent(owner, agent),
}));

const route = await import("../src/app/api/v1/me/agents/[agent]/route");
const call = (agent: string) => route.DELETE(new Request(`http://x/api/v1/me/agents/${agent}`, { method: "DELETE" }), { params: Promise.resolve({ agent }) });

beforeEach(() => {
  auth = { ok: true, via: "session", ownerId: "u1", email: null };
  disconnectAgent.mockReset();
  disconnectAgent.mockResolvedValue(2);
});

describe("DELETE /api/v1/me/agents/:agent", () => {
  it("disconnects the agent for a signed-in person", async () => {
    const res = await call("chatgpt");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ agent: "chatgpt", removed: 2 });
    expect(disconnectAgent).toHaveBeenCalledWith("u1", "chatgpt");
    expect(scopes.at(-1)).toBe("write");
  });

  it("takes the desktop app's own key, and refuses an agent's", async () => {
    auth = { ok: true, via: "api_key", ownerId: "u1", key: { name: "Markbase Desktop · Mac" } };
    expect((await call("codex")).status).toBe(200);
    auth = { ok: true, via: "api_key", ownerId: "u1", key: { name: "Codex · 2026-12-20" } };
    const res = await call("chatgpt");
    expect(res.status).toBe(403);
    expect(disconnectAgent).toHaveBeenCalledTimes(1);
  });

  it("refuses a caller the gate refuses, and a name that is no agent", async () => {
    auth = { ok: false, error: "Sign in first.", status: 401 };
    expect((await call("chatgpt")).status).toBe(401);
    auth = { ok: true, via: "session", ownerId: "u1", email: null };
    expect((await call("gemini")).status).toBe(404);
    expect(disconnectAgent).not.toHaveBeenCalled();
  });

  it("answers a failure it did not plan for with the shared sentence", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    disconnectAgent.mockRejectedValue(new Error("boom"));
    const res = await call("cursor");
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain("boom");
  });

  it("answers a preflight", () => {
    expect(route.OPTIONS().status).toBe(204);
  });
});
