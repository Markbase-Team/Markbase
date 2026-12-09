import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_APP_URL } from "@markbase/shared/instance";
import { GET } from "../src/app/mcp-registry-auth/route";
import nextConfig from "../next.config";

// The hosted MCP server is listed in the official MCP Registry as
// so.markbase/markbase (server.json at the repo root). The registry believes
// the name because markbase.so serves the matching public key.

const server = JSON.parse(readFileSync(new URL("../../../server.json", import.meta.url), "utf8")) as {
  name: string;
  title: string;
  description: string;
  websiteUrl: string;
  version: string;
  remotes: { type: string; url: string }[];
};

describe("server.json", () => {
  it("names markbase.so's own namespace and its hosted /mcp", () => {
    expect(server.name).toBe("so.markbase/markbase");
    expect(server.websiteUrl).toBe(DEFAULT_APP_URL);
    expect(server.remotes).toEqual([{ type: "streamable-http", url: `${DEFAULT_APP_URL}/mcp` }]);
  });

  it("fits the registry's limits", () => {
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.title.length).toBeLessThanOrEqual(100);
    expect(server.version).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe("/.well-known/mcp-registry-auth", () => {
  it("is rewritten to the route that answers it", async () => {
    const rewrites = await nextConfig.rewrites!();
    const list = Array.isArray(rewrites) ? rewrites : rewrites.beforeFiles ?? [];
    expect(list).toContainEqual({ source: "/.well-known/mcp-registry-auth", destination: "/mcp-registry-auth" });
  });

  it("serves the Ed25519 public key on markbase.so", async () => {
    const res = GET(new Request(`${DEFAULT_APP_URL}/mcp-registry-auth`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toMatch(/^v=MCPv1; k=ed25519; p=[A-Za-z0-9+/]{43}=\n$/);
  });

  it("is not there on any other host, a self-hosted copy included", async () => {
    expect(GET(new Request("https://docs.acme.internal/mcp-registry-auth")).status).toBe(404);
    expect(GET(new Request("http://localhost:3000/mcp-registry-auth")).status).toBe(404);
  });
});
