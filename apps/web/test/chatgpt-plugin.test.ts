import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { authorizationServerMetadata } from "@markbase/server/mcp-oauth";
import { DEFAULT_APP_URL } from "@markbase/shared/instance";
import { GET as challenge } from "../src/app/openai-apps-challenge/route";
import nextConfig from "../next.config";
import { SITE_DESCRIPTION } from "@/lib/seo";

// The package submitted to OpenAI's plugin directory (chatgpt-plugin/). These
// are the limits its upload checks, from developers.openai.com/apps-sdk/deploy/
// submission, so a listing change that breaks one fails here and not in review.

interface TestCase {
  description: string;
  prompt: string;
  tools_triggered?: string;
  expected_behavior?: string;
}

interface Manifest {
  name: string;
  description: string;
  extensions: {
    "com.openai": {
      interface: {
        displayName: string;
        shortDescription: string;
        longDescription: string;
        defaultPrompt: string[];
        brandColor: string;
        brandColorDark: string;
        logo: string;
      };
      review: { test_cases: { positive: TestCase[]; negative: TestCase[] } };
    };
  };
}

interface McpConfig {
  mcpServers: {
    markbase: {
      url: string;
      extensions: {
        "com.openai": {
          auth: { type: string; authorizationUrl: string; tokenUrl: string; registrationUrl: string; client: { mode: string } };
        };
      };
    };
  };
}

const dir = new URL("../../../chatgpt-plugin/", import.meta.url);
const manifest: Manifest = JSON.parse(readFileSync(new URL("plugin.json", dir), "utf8"));
const openai = manifest.extensions["com.openai"];

describe("the ChatGPT plugin package", () => {
  it("says what the site says about Markbase", () => {
    expect(manifest.description).toBe(SITE_DESCRIPTION);
    // OpenAI refuses "Always up-to-date docs" as a promise the plugin cannot keep.
    expect(openai.interface.longDescription).not.toMatch(/always up-to-date/i);
    expect(openai.interface.shortDescription).toBe("Up-to-date team knowledge");
  });

  it("fits the directory's limits", () => {
    expect(manifest.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(openai.interface.displayName.length).toBeLessThanOrEqual(30);
    expect(openai.interface.shortDescription.length).toBeLessThanOrEqual(30);
    expect(openai.interface.longDescription.length).toBeLessThanOrEqual(4000);
    expect(openai.interface.defaultPrompt.length).toBeLessThanOrEqual(3);
    for (const p of openai.interface.defaultPrompt) expect(p.length).toBeLessThanOrEqual(128);
    expect(new Set(openai.interface.defaultPrompt).size).toBe(openai.interface.defaultPrompt.length);
    expect(openai.interface.brandColor).toMatch(/^#[0-9A-F]{6}$/i);
    expect(openai.interface.brandColorDark).toMatch(/^#[0-9A-F]{6}$/i);
  });

  it("has exactly the review cases an MCP review needs: five that should work, three that should not", () => {
    const { positive, negative } = openai.review.test_cases;
    expect(positive).toHaveLength(5);
    expect(negative).toHaveLength(3);
    for (const c of positive) {
      expect(c.description && c.prompt && c.tools_triggered && c.expected_behavior).toBeTruthy();
    }
    for (const c of negative) expect(c.description && c.prompt).toBeTruthy();
  });

  it("declares the server's sign in the way the directory asks, matching what markbase.so serves", () => {
    const mcp: McpConfig = JSON.parse(readFileSync(new URL("mcp.json", dir), "utf8"));
    const server = mcp.mcpServers.markbase;
    const meta = authorizationServerMetadata("https://markbase.so");
    expect(server.url).toBe("https://markbase.so/mcp");
    // OAuth with dynamic client registration: the upload refuses a server with no auth.type.
    expect(server.extensions["com.openai"].auth).toEqual({
      type: "oauth",
      authorizationUrl: meta.authorization_endpoint,
      tokenUrl: meta.token_endpoint,
      registrationUrl: meta.registration_endpoint,
      client: { mode: "dcr" },
    });
  });

  it("holds only what an upload accepts", () => {
    // An apps manifest (.app.json) or lifecycle hooks make the upload refuse the package.
    expect(existsSync(new URL(".app.json", dir))).toBe(false);
    expect(existsSync(new URL("hooks", dir))).toBe(false);
    for (const f of ["mcp.json", "skills/get-started/SKILL.md", openai.interface.logo]) {
      expect(existsSync(new URL(f, dir)), f).toBe(true);
    }
  });
});

describe("/.well-known/openai-apps-challenge", () => {
  it("is rewritten to the route that answers it", async () => {
    const rewrites = await nextConfig.rewrites!();
    const list = Array.isArray(rewrites) ? rewrites : rewrites.beforeFiles ?? [];
    expect(list).toContainEqual({ source: "/.well-known/openai-apps-challenge", destination: "/openai-apps-challenge" });
  });

  it("serves the dashboard's token as plain text on markbase.so", async () => {
    const res = challenge(new Request(`${DEFAULT_APP_URL}/openai-apps-challenge`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("is not there on any other host, a self-hosted copy included", () => {
    expect(challenge(new Request("https://docs.acme.internal/openai-apps-challenge")).status).toBe(404);
  });
});
