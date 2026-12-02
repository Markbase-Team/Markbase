import { afterEach, describe, expect, it, vi } from "vitest";

// GET /api/v1, the public discovery manifest: no key, no data, and the commit
// the build was made from, so the smoke run after a deploy (scripts/canary.mjs)
// can tell when the domain serves the build it is about to check.

vi.mock("@/lib/agent-auth", async () => {
  const { NextResponse } = await import("next/server");
  return {
    agentJson: (data: object, status = 200) => NextResponse.json(data, { status }),
    preflight: () => new NextResponse(null, { status: 204 }),
  };
});

const route = await import("../src/app/api/v1/route");

const get = () => route.GET(new Request("https://markbase.test/api/v1"));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/v1", () => {
  it("names the API and its endpoints at this origin, and the commit Vercel built", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "0f3ae2b1234567890abcdef1234567890abcdef1");
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ name: "Markbase agent API", version: "1", commit: "0f3ae2b1234567890abcdef1234567890abcdef1" });
    expect(body.endpoints.create_doc).toBe("POST https://markbase.test/api/v1/docs  { title?, content?, vault_id? }");
  });

  it("has a null commit where no build said one: a Docker image, a dev server", async () => {
    expect((await (await get()).json()).commit).toBeNull();
  });

  it("answers the preflight", () => {
    expect(route.OPTIONS().status).toBe(204);
  });
});
