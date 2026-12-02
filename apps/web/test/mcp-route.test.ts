import { beforeEach, describe, expect, it, vi } from "vitest";

// POST /mcp, the hosted MCP server: both eras of the protocol on one URL. The
// key check, the instance's address and the analytics write are faked; what
// is checked is how the route tells a 2026-07-28 request from an earlier one
// and what it answers each with.

const events: [string | null, string, string | undefined][] = [];

vi.mock("@/lib/agent-auth", () => ({
  authenticateAgent: vi.fn(async () => ({ ok: true, via: "key", ownerId: "u1", keyId: "k1", scopes: ["read"] })),
}));
vi.mock("@/lib/instance-url", () => ({ instanceUrl: async () => "https://markbase.test" }));
vi.mock("@/lib/embed", () => ({ embedEnabled: () => false, claudeCardHost: () => "card.test" }));
vi.mock("@/lib/user-analytics", () => ({
  noteMcpEvent: (_caller: object, client: string | null, event: string, asked?: string) => events.push([client, event, asked]),
}));
vi.mock("@markbase/server/caller", () => ({ offersToken: () => true, forwardedCaller: (c: object) => c }));

const route = await import("../src/app/mcp/route");

const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "claude-code", version: "2.1.0" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

function post(body: object, headers: { [name: string]: string } = {}): Request {
  return new Request("https://markbase.test/mcp", {
    method: "POST",
    headers: { authorization: "Bearer mk_test", "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const modern = (method: string) => ({ "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method });

beforeEach(() => {
  events.length = 0;
});

describe("POST /mcp, 2026-07-28", () => {
  it("answers server/discover with no session id, and counts it as the client's hello", async () => {
    const res = await route.POST(post({ jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: META } }, modern("server/discover")));
    expect(res.status).toBe(200);
    expect(res.headers.get("Mcp-Session-Id")).toBeNull();
    const body = await res.json();
    expect(body.result).toMatchObject({ resultType: "complete", supportedVersions: ["2026-07-28"] });
    expect(events).toEqual([["claude-code", "initialize", undefined]]);
  });

  it("names its title, home page and light and dark icons, served by this instance", async () => {
    const res = await route.POST(post({ jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: META } }, modern("server/discover")));
    const info = (await res.json()).result._meta["io.modelcontextprotocol/serverInfo"];
    expect(info).toMatchObject({ name: "markbase-docs", title: "Markbase", websiteUrl: "https://markbase.test" });
    expect(info.icons).toEqual([
      { src: "https://markbase.test/mcp-icon.png", mimeType: "image/png", sizes: ["256x256"], theme: "light" },
      { src: "https://markbase.test/mcp-icon-dark.png", mimeType: "image/png", sizes: ["256x256"], theme: "dark" },
    ]);
  });

  it("answers a method it does not have with 404", async () => {
    const res = await route.POST(post({ jsonrpc: "2.0", id: 2, method: "ping", params: { _meta: META } }, modern("ping")));
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe(-32601);
  });

  it("answers a revision it does not speak with 400 and the ones it does", async () => {
    const meta = { ...META, "io.modelcontextprotocol/protocolVersion": "2099-01-01" };
    const res = await route.POST(
      post({ jsonrpc: "2.0", id: 3, method: "tools/list", params: { _meta: meta } }, { "MCP-Protocol-Version": "2099-01-01", "Mcp-Method": "tools/list" })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatchObject({ code: -32022, data: { supported: ["2026-07-28"] } });
  });

  it("refuses headers that say something other than the body, before answering anything", async () => {
    const res = await route.POST(post({ jsonrpc: "2.0", id: 4, method: "tools/list", params: { _meta: META } }, modern("tools/call")));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe(-32020);
    expect(events).toEqual([]);
  });

  it("refuses a batch: one message per request", async () => {
    const res = await route.POST(post([{ jsonrpc: "2.0", id: 5, method: "tools/list", params: { _meta: META } }], modern("tools/list")));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe(-32600);
  });
});

describe("POST /mcp, earlier revisions", () => {
  it("still opens with initialize and hands back a session id with the client's name", async () => {
    const res = await route.POST(
      post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", clientInfo: { name: "codex-mcp-client" } } })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Mcp-Session-Id")).toMatch(/^mb1\./);
    expect((await res.json()).result.protocolVersion).toBe("2025-11-25");
  });

  it("answers a method it does not have with 200 and the error in the body, as before", async () => {
    const res = await route.POST(post({ jsonrpc: "2.0", id: 2, method: "server/nothing" }));
    expect(res.status).toBe(200);
    expect((await res.json()).error.code).toBe(-32601);
  });

  it("answers a batch with a batch", async () => {
    const res = await route.POST(post([{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", id: 2, method: "ping" }]));
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveLength(2);
  });
});
