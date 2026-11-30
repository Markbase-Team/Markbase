import { beforeEach, describe, expect, it, vi } from "vitest";
import { UNEXPECTED_ANSWER } from "@markbase/shared/failure";

// PUT /api/v1/me/profile when the save fails: a name that is too long is the
// caller's to fix, in the store's own words; anything else is the server's,
// answered with the shared sentence and the CORS headers every /api/v1 answer
// carries, with the store's words in the log.

type Auth = { ok: true; ownerId: string } | { ok: false; error: string; status: number };
let auth: Auth = { ok: true, ownerId: "u1" };
const set = vi.fn();

vi.mock("@/lib/agent-auth", async () => {
  const { NextResponse } = await import("next/server");
  return {
    authenticateAgent: vi.fn(async () => auth),
    agentJson: (data: object, status = 200) => NextResponse.json(data, { status }),
    preflight: () => new NextResponse(null, { status: 204 }),
    CORS_HEADERS: { "Access-Control-Allow-Origin": "*" },
  };
});
vi.mock("@markbase/docs/server", () => ({
  setUserDisplayName: (id: string, name: string) => set(id, name),
  forgetOwnerName: vi.fn(),
  getUserProfile: vi.fn(async () => ({ display_name: "Ada" })),
}));

const route = await import("../src/app/api/v1/me/profile/route");

const put = (display_name: string) =>
  route.PUT(new Request("http://x/api/v1/me/profile", { method: "PUT", body: JSON.stringify({ display_name }) }));

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  auth = { ok: true, ownerId: "u1" };
  set.mockReset();
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("PUT /api/v1/me/profile", () => {
  it("saves the name", async () => {
    set.mockResolvedValueOnce({ display_name: "Ada" });
    const res = await put("Ada");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ display_name: "Ada" });
    expect(set).toHaveBeenCalledWith("u1", "Ada");
    error.mockRestore();
  });

  it("a name that is too long is a 400 in the store's words", async () => {
    set.mockRejectedValueOnce(new Error("A display name is at most 60 characters."));
    const res = await put("x".repeat(61));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "A display name is at most 60 characters." });
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("anything else is the shared sentence, with CORS, and the store's words in the log", async () => {
    const down = new Error("permission denied for table user_profiles");
    set.mockRejectedValueOnce(down);
    const res = await put("Ada");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(error).toHaveBeenCalledWith("[me profile] permission denied for table user_profiles", down);
    error.mockRestore();
  });
});
