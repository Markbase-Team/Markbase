import { beforeEach, describe, expect, it, vi } from "vitest";

// POST /mcp, the hosted MCP server: both eras of the protocol on one URL. The
// key check, the instance's address and the analytics write are faked; what
// is checked is how the route tells a 2026-07-28 request from an earlier one
// and what it answers each with.

// The embed is off unless a test turns it on; who may use it is the real rule.
const embed = vi.hoisted(() => ({ on: false }));

const events: [string | null, string, string | undefined][] = [];

vi.mock("@/lib/agent-auth", () => ({
  authenticateAgent: vi.fn(async () => ({ ok: true, via: "key", ownerId: "u1", keyId: "k1", scopes: ["read"] })),
}));
const flags = vi.hoisted(() => ({ on: [] as string[] }));
vi.mock("@markbase/server/flags", () => ({ flagsFor: async () => flags.on }));
vi.mock("@/lib/instance-url", () => ({ instanceUrl: async () => "https://markbase.test" }));
vi.mock("@/lib/embed", async (original) => ({
  ...(await original<typeof import("../src/lib/embed")>()),
  embedEnabled: () => embed.on,
  claudeCardHost: () => "card.test",
}));
vi.mock("@/lib/user-analytics", () => ({
  noteMcpEvent: (_caller: object, client: string | null, event: string, asked?: string) => events.push([client, event, asked]),
}));
vi.mock("@markbase/server/caller", () => ({ offersToken: () => true, forwardedCaller: (c: object) => c }));

const route = await import("../src/app/mcp/route");
const { authenticateAgent } = await import("@/lib/agent-auth");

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

// The overview the instructions carry is read from the API (/docs/start). By
// default that read fails, so a test that does not care gets the plain
// instructions; the tests below say what it answers.
const startReads: Request[] = [];
let startAnswer: () => Promise<Response> = async () => {
  throw new Error("offline");
};
vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
  const req = new Request(input, init);
  if (new URL(req.url).pathname === "/api/v1/docs/start") {
    startReads.push(req);
    return startAnswer();
  }
  throw new Error(`unexpected fetch ${req.url}`);
});

beforeEach(() => {
  embed.on = false;
  events.length = 0;
  startReads.length = 0;
  startAnswer = async () => {
    throw new Error("offline");
  };
});

describe("POST /mcp, tools behind a flag", () => {
  it("lists them only for an account the flag is on for", async () => {
    const names = async () => {
      const res = await route.POST(post({ jsonrpc: "2.0", id: 1, method: "tools/list" }));
      return ((await res.json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    };
    expect(await names()).not.toContain("docs_sendTask");
    flags.on = ["marknet"];
    expect(await names()).toContain("docs_sendTask");
    flags.on = [];
  });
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

describe("the account's vault overview in the instructions", () => {
  const START = {
    vaults: [{ id: "v1", name: "First Vault" }],
    documents: [{ id: "d1", title: "PRD: Dark mode", excerpt: "", vault_id: "v1", updated_at: "2026-12-02" }],
    suggestions: [],
  };

  it("names the vaults on server/discover, read with the caller's key and marked as context", async () => {
    startAnswer = async () => Response.json(START);
    const res = await route.POST(post({ jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: META } }, modern("server/discover")));
    const { instructions } = (await res.json()).result;
    expect(instructions).toContain('Your Markbase vaults: First Vault ("PRD: Dark mode")');
    expect(startReads).toHaveLength(1);
    expect(startReads[0].headers.get("authorization")).toBe("Bearer mk_test");
    expect(startReads[0].headers.get("x-agent-context")).toBe("1");
  });

  it("names them on an earlier revision's initialize too", async () => {
    startAnswer = async () => Response.json(START);
    const res = await route.POST(post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } }));
    expect((await res.json()).result.instructions).toContain("First Vault");
  });

  it("connects with the plain instructions when the read fails, is refused or answers something else", async () => {
    for (const answer of [
      async () => {
        throw new Error("offline");
      },
      async () => Response.json({ error: "no" }, { status: 500 }),
      async () => Response.json({ hello: "world" }),
    ]) {
      startAnswer = answer;
      const res = await route.POST(post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } }));
      expect(res.status).toBe(200);
      const { instructions } = (await res.json()).result;
      expect(instructions).not.toContain("Your Markbase vaults");
      expect(instructions).toContain("Markbase is the person's collaborative markdown workspace");
    }
  });

  it("does not read it for anything but the hello", async () => {
    startAnswer = async () => Response.json(START);
    await route.POST(post({ jsonrpc: "2.0", id: 2, method: "tools/list", params: { _meta: META } }, modern("tools/list")));
    await route.POST(post([{ jsonrpc: "2.0", id: 1, method: "ping" }]));
    expect(startReads).toHaveLength(0);
  });
});

describe("the embed's tools", () => {
  async function toolNames(capability: string | null): Promise<string[]> {
    const caller = { ok: true, via: "api_key", ownerId: "u1", key: { id: "k1", capability, scopes: ["read", "write"] } };
    vi.mocked(authenticateAgent).mockResolvedValueOnce(caller as Awaited<ReturnType<typeof authenticateAgent>>);
    const res = await route.POST(post({ jsonrpc: "2.0", id: 1, method: "tools/list" }));
    return (await res.json()).result.tools.map((tool: { name: string }) => tool.name);
  }

  it("are offered to a connection with full access, and to no other", async () => {
    embed.on = true;
    expect(await toolNames(null)).toEqual(expect.arrayContaining(["me_openApp", "me_embedSession"]));
    for (const capability of ["editor", "commenter", "viewer"]) {
      const names = await toolNames(capability);
      expect(names).toContain("docs_readDoc");
      expect(names).not.toContain("me_openApp");
      expect(names).not.toContain("me_embedSession");
    }
  });

  it("are offered to nobody while the embed is off", async () => {
    expect(await toolNames(null)).not.toContain("me_openApp");
  });
});

describe("POST /mcp, the change card", () => {
  it("lists docs_showChanges with its card, and settling a conflict for the card alone", async () => {
    const res = await route.POST(post({ jsonrpc: "2.0", id: 1, method: "tools/list" }));
    const tools: { name: string; _meta?: object }[] = (await res.json()).result.tools;
    const meta = (name: string) => tools.find((t) => t.name === name)?._meta;
    expect(meta("docs_showChanges")).toMatchObject({ ui: { resourceUri: "ui://markbase/changes" } });
    expect(meta("docs_settleConflict")).toEqual({ ui: { visibility: ["app"] } });
    // The card presses these too, and agents keep them.
    for (const name of ["docs_acceptRevisions", "docs_rejectRevisions"]) {
      expect(tools.map((t) => t.name)).toContain(name);
      expect(meta(name)).toBeUndefined();
    }
  });
});
