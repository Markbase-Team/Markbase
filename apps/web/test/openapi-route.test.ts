import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ENDPOINTS } from "@markbase/shared/docs/endpoints";
import { openApiPath } from "@markbase/shared/docs/openapi";

// GET /api/v1/openapi.json: the API as an OpenAPI document, public and cached,
// at the address the deployment says it lives at. llms.txt points agents at it.

const route = await import("../src/app/api/v1/openapi.json/route");

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/v1/openapi.json", () => {
  it("serves the document as public, cacheable JSON any origin may read", async () => {
    const res = route.GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const body = await res.json();
    expect(body.openapi).toBe("3.1.0");
    const ids = Object.values(body.paths as { [path: string]: { [method: string]: { operationId: string } } })
      .flatMap((item) => Object.values(item))
      .map((op) => op.operationId)
      .sort();
    expect(ids).toEqual(AGENT_ENDPOINTS.map((e) => e.id).sort());
    for (const e of AGENT_ENDPOINTS) expect(body.paths[openApiPath(e.path)][e.method.toLowerCase()]).toBeDefined();
  });

  it("lives at markbase.so unless APP_URL says otherwise, and signs in at that instance's OAuth endpoints", async () => {
    const hosted = await route.GET().json();
    expect(hosted.servers).toEqual([{ url: "https://markbase.so/api/v1" }]);
    expect(hosted.components.securitySchemes.oauth2.flows.authorizationCode).toMatchObject({
      authorizationUrl: "https://markbase.so/oauth/authorize",
      tokenUrl: "https://markbase.so/oauth/token",
    });

    vi.stubEnv("APP_URL", "https://docs.example.com/");
    const own = await route.GET().json();
    expect(own.servers).toEqual([{ url: "https://docs.example.com/api/v1" }]);
    expect(own.components.securitySchemes.oauth2.flows.authorizationCode.tokenUrl).toBe("https://docs.example.com/oauth/token");
  });

  it("is where llms.txt sends agents for the HTTP API", async () => {
    const { GET } = await import("@/app/llms.txt/route");
    expect(await GET().text()).toContain("https://markbase.so/api/v1/openapi.json");
  });
});
