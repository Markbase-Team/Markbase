import { describe, expect, it } from "vitest";
import { toolRequest, type AgentTool } from "../src/endpoint-tools";
import {
  MCP_MODERN_VERSIONS,
  answerMcp,
  answerMcpLine,
  clientNameIn,
  clientNameOf,
  isModernMcpMessage,
  mcpHeaderMismatch,
  mcpHttpStatus,
  sessionIdFor,
  type JsonObject,
  type McpApp,
  type McpHost,
  type McpPrompt,
  type ToolAnswer,
} from "../src/mcp-http";

const READ: AgentTool = {
  name: "docs_readDoc",
  description: "Read a document (markdown + current version) — Always read before you edit",
  method: "GET",
  path: "/docs/:id",
  params: [{ name: "tab", type: "string" }],
  readOnly: true,
  destructive: false,
  openWorld: false,
};
const EDIT: AgentTool = {
  name: "docs_editDoc",
  description: "Edit a passage (quote → insert) — the only way to change a doc",
  method: "POST",
  path: "/docs/:id/edits",
  params: [{ name: "quote", type: "string", required: true }],
  readOnly: false,
  destructive: false,
  openWorld: false,
};

function host(answer: ToolAnswer = { ok: true, status: 200, body: '{"ok":true}' }) {
  const calls: { tool: string; args: JsonObject }[] = [];
  const h: McpHost = {
    name: "markbase-docs",
    version: "1.0.0",
    tools: () => [READ, EDIT],
    async call(tool, args) {
      calls.push({ tool: tool.name, args });
      return answer;
    },
  };
  return { h, calls };
}

describe("toolRequest", () => {
  it("fills the path and puts the rest of a read in the query", () => {
    expect(toolRequest(READ, { id: "a b", tab: "notes" })).toEqual({ method: "GET", path: "/docs/a%20b?tab=notes" });
  });

  it("puts the rest of a write in the JSON body", () => {
    expect(toolRequest(EDIT, { id: "d1", quote: "x" })).toEqual({
      method: "POST",
      path: "/docs/d1/edits",
      body: '{"quote":"x"}',
    });
  });

  it("names a missing path parameter", () => {
    expect(() => toolRequest(READ, {})).toThrow("Missing path param: id");
  });
});

describe("answerMcp", () => {
  it("calls a tool with no arguments when the arguments aren't an object, and answers nothing that isn't a request", async () => {
    const { h, calls } = host();
    await answerMcp({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "docs_readDoc", arguments: "x" } }, h);
    expect(calls).toEqual([{ tool: "docs_readDoc", args: {} }]);
    expect(await answerMcp(["not", "a", "request"], h)).toMatchObject({ error: { code: -32600 } });
    expect(await answerMcp({ jsonrpc: "1.0", id: 1, method: "ping" }, h)).toMatchObject({ error: { code: -32600 } });
    // A response a client sent us needs no answer.
    expect(await answerMcp({ jsonrpc: "2.0", id: 1, result: {} }, h)).toBeNull();
    expect(await answerMcp({ jsonrpc: "2.0", id: 1, error: { code: 1, message: "x" } }, h)).toBeNull();
  });

  it("answers initialize with the version the client asked for, when it knows it", async () => {
    const { h } = host();
    const a = await answerMcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, h);
    expect(a).toMatchObject({ id: 1, result: { protocolVersion: "2025-06-18", serverInfo: { name: "markbase-docs" } } });
  });

  it("offers its newest version to a client asking for one it does not know", async () => {
    const { h } = host();
    const a = await answerMcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } }, h);
    expect(a).toMatchObject({ result: { protocolVersion: "2025-11-25" } });
  });

  it("lists the tools with their input schema", async () => {
    const { h } = host();
    const a = await answerMcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }, h);
    expect(a).toMatchObject({
      result: {
        tools: [
          {
            name: "docs_readDoc",
            title: "Read a document",
            inputSchema: { type: "object", required: ["id"] },
            annotations: { title: "Read a document", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
          },
          {
            name: "docs_editDoc",
            title: "Edit a passage",
            inputSchema: { required: ["id", "quote"] },
            annotations: { readOnlyHint: false, destructiveHint: true },
          },
        ],
      },
    });
  });

  it("runs a tool and returns the API's answer as text", async () => {
    const { h, calls } = host();
    const a = await answerMcp(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "docs_readDoc", arguments: { id: "d1" } } },
      h
    );
    expect(calls).toEqual([{ tool: "docs_readDoc", args: { id: "d1" } }]);
    expect(a).toMatchObject({ result: { isError: false, content: [{ type: "text", text: '{\n  "ok": true\n}' }] } });
  });

  it("reports an API refusal as a tool error, with its status", async () => {
    const { h } = host({ ok: false, status: 403, body: '{"error":"no"}' });
    const a = await answerMcp(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "docs_readDoc", arguments: { id: "d1" } } },
      h
    );
    expect(a).toMatchObject({ result: { isError: true, content: [{ text: expect.stringContaining("HTTP 403") }] } });
  });

  it("does not run a tool it does not offer", async () => {
    const { h, calls } = host();
    const a = await answerMcp({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "docs_dropEverything" } }, h);
    expect(calls).toEqual([]);
    expect(a).toMatchObject({ result: { isError: true } });
  });

  it("has no answer for a notification", async () => {
    const { h } = host();
    expect(await answerMcp({ jsonrpc: "2.0", method: "notifications/initialized" }, h)).toBeNull();
  });

  it("refuses a method it does not have, and a message that is not a request", async () => {
    const { h } = host();
    expect(await answerMcp({ jsonrpc: "2.0", id: 6, method: "resources/list" }, h)).toMatchObject({ error: { code: -32601 } });
    expect(await answerMcp("hello", h)).toMatchObject({ error: { code: -32600 } });
  });
});

describe("the client's name in the session id", () => {
  it("is read from initialize and survives the round trip", () => {
    const name = clientNameIn({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "claude-ai" } } });
    expect(name).toBe("claude-ai");
    expect(clientNameOf(sessionIdFor("Clüde Desktop"))).toBe("Clüde Desktop");
  });

  it("is null for a message that is not an initialize with a clientInfo object", () => {
    expect(clientNameIn("initialize")).toBeNull();
    expect(clientNameIn({ jsonrpc: "2.0", id: 1, method: "initialize", params: "x" })).toBeNull();
    expect(clientNameIn({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: "x" } })).toBeNull();
  });

  it("is null for an id this server did not issue", () => {
    expect(clientNameOf(null)).toBeNull();
    expect(clientNameOf("abc")).toBeNull();
    expect(clientNameOf("mb1.!!!")).toBeNull();
    expect(clientNameOf(sessionIdFor("a\nb"))).toBeNull();
  });
});

describe("what the host is told of", () => {
  async function eventsFor(messages: JsonObject[]): Promise<string[]> {
    const events: string[] = [];
    const { h } = host();
    h.onEvent = (event, asked) => events.push(asked ? `${event}:${asked}` : event);
    for (const m of messages) await answerMcp(m, h);
    return events;
  }

  it("hears the hello, the tool listing, and a tool or method that is not there", async () => {
    expect(
      await eventsFor([
        { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "docs_dropEverything" } },
        { jsonrpc: "2.0", id: 4, method: "resources/list" },
      ])
    ).toEqual(["initialize", "tools_list", "unknown_tool:docs_dropEverything", "unknown_method:resources/list"]);
  });

  it("hears nothing for a tool call that reaches a tool, a ping or a notification", async () => {
    expect(
      await eventsFor([
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "docs_readDoc", arguments: { id: "d1" } } },
        { jsonrpc: "2.0", id: 2, method: "ping" },
        { jsonrpc: "2.0", method: "notifications/initialized" },
      ])
    ).toEqual([]);
  });
});

describe("what a host may do", () => {
  it("may take a moment to say which tools it has", async () => {
    const { h } = host();
    const tools = h.tools();
    h.tools = async () => tools;
    const listed = await answerMcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, h);
    expect(listed).toMatchObject({ result: { tools: [{ name: "docs_readDoc" }, { name: "docs_editDoc" }] } });
    const called = await answerMcp({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "docs_readDoc", arguments: { id: "d1" } } }, h);
    expect(called).toMatchObject({ result: { isError: false } });
  });

  it("may throw to tell the agent something other than a status", async () => {
    const { h } = host();
    h.call = async () => {
      throw new Error("Sign in at https://example.test/login, then try again.");
    };
    const a = await answerMcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "docs_readDoc", arguments: { id: "d1" } } }, h);
    expect(a).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: { content: [{ type: "text", text: "Sign in at https://example.test/login, then try again." }], isError: true },
    });
  });

  it("answers an older client in the protocol revision it asked for", async () => {
    const { h } = host();
    const a = await answerMcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } }, h);
    expect(a).toMatchObject({ result: { protocolVersion: "2024-11-05" } });
  });
});

describe("answerMcpLine", () => {
  const INIT = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"claude-code"}}}';

  it("answers one message on a line with one line", async () => {
    const { h } = host();
    const out = await answerMcpLine(INIT, h);
    expect(JSON.parse(out ?? "")).toMatchObject({ id: 1, result: { serverInfo: { name: "markbase-docs" } } });
    expect(out).not.toContain("\n");
  });

  it("has nothing to say to a notification or a blank line", async () => {
    const { h } = host();
    expect(await answerMcpLine('{"jsonrpc":"2.0","method":"notifications/initialized"}', h)).toBeNull();
    expect(await answerMcpLine("   ", h)).toBeNull();
  });

  it("answers a line that is not JSON with a parse error", async () => {
    const { h } = host();
    expect(JSON.parse((await answerMcpLine("{not json", h)) ?? "")).toMatchObject({ id: null, error: { code: -32700 } });
  });

  it("answers a batch with a batch, leaving out its notifications", async () => {
    const { h } = host();
    const out = await answerMcpLine(
      '[{"jsonrpc":"2.0","id":1,"method":"ping"},{"jsonrpc":"2.0","method":"notifications/initialized"},{"jsonrpc":"2.0","id":2,"method":"ping"}]',
      h
    );
    expect(JSON.parse(out ?? "")).toEqual([
      { jsonrpc: "2.0", id: 1, result: {} },
      { jsonrpc: "2.0", id: 2, result: {} },
    ]);
  });

  it("shows each message to the caller before answering it", async () => {
    const { h } = host();
    const methods: string[] = [];
    await answerMcpLine(INIT, h, (m) => {
      if (typeof m === "object" && m !== null && !Array.isArray(m) && typeof m.method === "string") methods.push(m.method);
    });
    expect(methods).toEqual(["initialize"]);
  });
});

// 2026-07-28: no handshake, the revision and the client's capabilities on
// every request, and `server/discover` in place of `initialize`.
describe("a 2026-07-28 request", () => {
  const META = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "claude-code", version: "2.1.0" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const req = (method: string, params: JsonObject = {}, id: number | string = 1): JsonObject => ({
    jsonrpc: "2.0",
    id,
    method,
    params: { ...params, _meta: META },
  });
  const SERVER = { "io.modelcontextprotocol/serverInfo": { name: "markbase-docs", version: "1.0.0" } };
  const CARD: McpApp = { uri: "ui://doc", name: "Doc", description: "A doc", tools: ["docs_readDoc"], html: "<p>hi</p>" };
  const STARTER: McpPrompt = { name: "start", title: "Start", description: "Begin", text: "Get me started" };

  it("is answered by server/discover with the revisions, the capabilities and who the server is", async () => {
    const { h } = host();
    const events: string[] = [];
    h.instructions = "Use the docs tools.";
    h.onEvent = (e) => events.push(e);
    expect(await answerMcp(req("server/discover"), h)).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        resultType: "complete",
        supportedVersions: MCP_MODERN_VERSIONS,
        capabilities: { tools: {} },
        instructions: "Use the docs tools.",
        ttlMs: 300000,
        cacheScope: "private",
        _meta: SERVER,
      },
    });
    // Discover is the client's hello: counted as one, never as a method that is not there.
    expect(events).toEqual(["initialize"]);
  });

  it("says who it is with its title, home page and icons, on every answer and in initialize", async () => {
    const { h } = host();
    h.title = "Markbase";
    h.websiteUrl = "https://markbase.test";
    h.icons = [
      { src: "https://markbase.test/mcp-icon.png", mimeType: "image/png", sizes: ["256x256"], theme: "light" },
      { src: "https://markbase.test/mcp-icon-dark.png", mimeType: "image/png", sizes: ["256x256"], theme: "dark" },
    ];
    const info = {
      name: "markbase-docs",
      version: "1.0.0",
      title: "Markbase",
      websiteUrl: "https://markbase.test",
      icons: [
        { src: "https://markbase.test/mcp-icon.png", mimeType: "image/png", sizes: ["256x256"], theme: "light" },
        { src: "https://markbase.test/mcp-icon-dark.png", mimeType: "image/png", sizes: ["256x256"], theme: "dark" },
      ],
    };
    const discovered = await answerMcp(req("server/discover"), h);
    expect((discovered?.result as JsonObject)._meta).toEqual({ "io.modelcontextprotocol/serverInfo": info });
    const legacy = await answerMcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } }, h);
    expect((legacy?.result as JsonObject).serverInfo).toEqual(info);
  });

  it("leaves out the title, home page and icons it was not given, and an empty icon list", async () => {
    const { h } = host();
    h.icons = [];
    const legacy = await answerMcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } }, h);
    expect((legacy?.result as JsonObject).serverInfo).toEqual({ name: "markbase-docs", version: "1.0.0" });
  });

  it("names cards and starters in discover's capabilities, and leaves instructions out when there are none", async () => {
    const { h } = host();
    h.apps = [CARD];
    h.prompts = [STARTER];
    const answer = await answerMcp(req("server/discover"), h);
    expect(answer?.result).toMatchObject({ capabilities: { tools: {}, resources: {}, prompts: {} } });
    expect(answer?.result).not.toHaveProperty("instructions");
  });

  it("lists the tools as complete and cacheable, signed by the server", async () => {
    const { h } = host();
    const answer = await answerMcp(req("tools/list"), h);
    expect(answer?.result).toMatchObject({ resultType: "complete", ttlMs: 300000, cacheScope: "private", _meta: SERVER });
    expect((answer?.result as { tools: { name: string }[] }).tools.map((t) => t.name)).toEqual(["docs_readDoc", "docs_editDoc"]);
  });

  it("runs a tool, and the result is complete but not cacheable", async () => {
    const { h, calls } = host();
    const answer = await answerMcp(req("tools/call", { name: "docs_readDoc", arguments: { id: "d1" } }), h);
    expect(answer?.result).toEqual({
      resultType: "complete",
      content: [{ type: "text", text: '{\n  "ok": true\n}' }],
      isError: false,
      _meta: SERVER,
    });
    expect(calls).toEqual([{ tool: "docs_readDoc", args: { id: "d1" } }]);
  });

  it("serves cards and starters the way the earlier revisions do", async () => {
    const { h } = host();
    h.apps = [CARD];
    h.prompts = [STARTER];
    expect((await answerMcp(req("resources/list"), h))?.result).toMatchObject({ resultType: "complete", cacheScope: "private" });
    expect((await answerMcp(req("resources/templates/list"), h))?.result).toMatchObject({ resourceTemplates: [] });
    expect((await answerMcp(req("resources/read", { uri: "ui://doc" }), h))?.result).toMatchObject({
      resultType: "complete",
      contents: [{ uri: "ui://doc", text: "<p>hi</p>" }],
    });
    expect((await answerMcp(req("prompts/list"), h))?.result).toMatchObject({ prompts: [{ name: "start" }], ttlMs: 300000 });
    const got = (await answerMcp(req("prompts/get", { name: "start" }), h))?.result;
    expect(got).toMatchObject({ resultType: "complete", messages: [{ role: "user" }] });
    expect(got).not.toHaveProperty("ttlMs");
  });

  it("answers a missing card with Invalid params, the code 2026-07-28 gives it (-32002 before)", async () => {
    const { h } = host();
    h.apps = [CARD];
    expect((await answerMcp(req("resources/read", { uri: "ui://gone" }), h))?.error).toMatchObject({ code: -32602 });
    const legacy = { jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: "ui://gone" } };
    expect((await answerMcp(legacy, h))?.error).toMatchObject({ code: -32002 });
  });

  it("has no ping and no initialize: both are earlier revisions' methods", async () => {
    const { h } = host();
    const events: [string, string | undefined][] = [];
    h.onEvent = (e, asked) => events.push([e, asked]);
    expect((await answerMcp(req("ping"), h))?.error).toMatchObject({ code: -32601 });
    expect((await answerMcp(req("initialize"), h))?.error).toMatchObject({ code: -32601 });
    expect(events).toEqual([
      ["unknown_method", "ping"],
      ["unknown_method", "initialize"],
    ]);
  });

  it("refuses a revision it does not speak, naming the ones it does", async () => {
    const { h } = host();
    const message = { ...req("tools/list"), params: { _meta: { ...META, "io.modelcontextprotocol/protocolVersion": "1900-01-01" } } };
    expect(await answerMcp(message, h)).toEqual({
      jsonrpc: "2.0",
      id: 1,
      error: {
        code: -32022,
        message: "Unsupported protocol version",
        data: { supported: ["2026-07-28"], requested: "1900-01-01" },
      },
    });
  });

  it("refuses one without the client's capabilities, and a discover without any _meta", async () => {
    const { h } = host();
    const noCaps = {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
    };
    expect((await answerMcp(noCaps, h))?.error).toMatchObject({ code: -32602 });
    expect((await answerMcp({ jsonrpc: "2.0", id: 3, method: "server/discover" }, h))?.error).toMatchObject({ code: -32602 });
  });

  it("is told apart from an earlier revision's request by its _meta", () => {
    expect(isModernMcpMessage(req("tools/list"))).toBe(true);
    expect(isModernMcpMessage({ jsonrpc: "2.0", id: 1, method: "server/discover" })).toBe(true);
    expect(isModernMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: {} } })).toBe(false);
    expect(isModernMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" })).toBe(false);
    expect(isModernMcpMessage({ jsonrpc: "2.0", id: 1 })).toBe(false);
    expect(isModernMcpMessage("nope")).toBe(false);
  });

  it("names its client on every request, not only in initialize", () => {
    expect(clientNameIn(req("tools/call", { name: "docs_readDoc" }))).toBe("claude-code");
    expect(clientNameIn({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { clientInfo: { name: "x" } } })).toBeNull();
  });

  it("is answered over stdio too, a line at a time", async () => {
    const { h } = host();
    const line = await answerMcpLine(JSON.stringify(req("server/discover")), h);
    expect(JSON.parse(line ?? "")).toMatchObject({ result: { resultType: "complete", supportedVersions: ["2026-07-28"] } });
  });
});

describe("mcpHttpStatus", () => {
  it("is 404 for a method that is not there and 400 for any other refusal, in 2026-07-28", () => {
    expect(mcpHttpStatus({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "x" } }, true)).toBe(404);
    expect(mcpHttpStatus({ jsonrpc: "2.0", id: 1, error: { code: -32022, message: "x" } }, true)).toBe(400);
    expect(mcpHttpStatus({ jsonrpc: "2.0", id: 1, result: {} }, true)).toBe(200);
  });

  it("is always 200 in the earlier revisions", () => {
    expect(mcpHttpStatus({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "x" } }, false)).toBe(200);
  });
});

describe("mcpHeaderMismatch", () => {
  const META = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const call = (name: string): JsonObject => ({
    jsonrpc: "2.0",
    id: 7,
    method: "tools/call",
    params: { name, arguments: {}, _meta: META },
  });
  const headers =
    (h: { [name: string]: string }) =>
    (name: string): string | null =>
      h[name] ?? null;
  const ok = { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "docs_readDoc" };
  const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

  it("passes headers that say what the body says", () => {
    expect(mcpHeaderMismatch(call("docs_readDoc"), headers(ok))).toBeNull();
  });

  it("decodes a Base64 name before comparing it", () => {
    expect(mcpHeaderMismatch(call("문서"), headers({ ...ok, "mcp-name": `=?base64?${b64("문서")}?=` }))).toBeNull();
  });

  it("does not ask for Mcp-Name where the method names nothing", () => {
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: META } };
    expect(mcpHeaderMismatch(list, headers({ "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list" }))).toBeNull();
  });

  it("checks nothing for an earlier revision's request, or something that is not one", () => {
    expect(mcpHeaderMismatch({ jsonrpc: "2.0", id: 1, method: "tools/list" }, headers({}))).toBeNull();
    expect(mcpHeaderMismatch("nope", headers({}))).toBeNull();
  });

  it.each([
    ["a missing version", { ...ok, "mcp-protocol-version": undefined }, "MCP-Protocol-Version is missing"],
    ["another version", { ...ok, "mcp-protocol-version": "2025-11-25" }, "does not match the body's '2026-07-28'"],
    ["a missing method", { ...ok, "mcp-method": undefined }, "Mcp-Method is missing"],
    ["another method", { ...ok, "mcp-method": "tools/list" }, "Mcp-Method 'tools/list'"],
    ["a missing name", { ...ok, "mcp-name": undefined }, "Mcp-Name is missing"],
    ["another name", { ...ok, "mcp-name": "docs_editDoc" }, "Mcp-Name does not match the body's name"],
    ["broken Base64", { ...ok, "mcp-name": "=?base64?%%%?=" }, "Mcp-Name does not match"],
    ["Base64 that is not UTF-8", { ...ok, "mcp-name": `=?base64?${btoa("\xff\xfe")}?=` }, "not valid Base64"],
  ])("refuses %s with HeaderMismatch", (_, h, words) => {
    const clean: { [name: string]: string } = {};
    for (const [k, v] of Object.entries(h)) if (v !== undefined) clean[k] = v;
    const answer = mcpHeaderMismatch(call("docs_readDoc"), headers(clean));
    expect(answer).toMatchObject({ jsonrpc: "2.0", id: 7, error: { code: -32020 } });
    expect((answer?.error as { message: string }).message).toContain(words);
  });

  it("compares a resource's uri, and answers a request with no id with a null id", () => {
    const read = { jsonrpc: "2.0", method: "resources/read", params: { uri: "ui://doc", _meta: META } };
    const h = { "mcp-protocol-version": "2026-07-28", "mcp-method": "resources/read" };
    expect(mcpHeaderMismatch(read, headers({ ...h, "mcp-name": "ui://doc" }))).toBeNull();
    expect(mcpHeaderMismatch(read, headers({ ...h, "mcp-name": "ui://other" }))).toMatchObject({ id: null });
  });

  it("does not hold a discover without a version to a version header it cannot compare", () => {
    const discover = { jsonrpc: "2.0", id: 1, method: "server/discover" };
    expect(mcpHeaderMismatch(discover, headers({ "mcp-protocol-version": "2026-07-28", "mcp-method": "server/discover" }))).toBeNull();
  });
});
