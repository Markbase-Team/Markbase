import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { callTool, toolsFor, TOOL_SERVER_NAME, type ToolCaller, type ToolHooks } from "../tools";

// The tools, as an MCP server on this computer. Each conversation has a token
// of its own, which is how a call says where it comes from: the agent never
// sees the person's key, and cannot speak as another agent or conversation.

/** What an agent's program needs to reach its tools. */
export interface ToolAccess {
  name: string;
  url: string;
  token: string;
}

type Json = { [key: string]: unknown };
const MAX_BODY = 400_000;
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

async function readBody(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += (part as Buffer).length;
    if (size > MAX_BODY) throw new Error("too long");
    parts.push(part as Buffer);
  }
  return Buffer.concat(parts).toString("utf8");
}

export class ToolServer {
  private readonly callers = new Map<string, () => ToolCaller>();
  private server: Server | null = null;
  private url = "";

  constructor(private readonly hooks: ToolHooks) {}

  async start(): Promise<void> {
    const server = createServer((req, res) => void this.answer(req, res).catch(() => res.writeHead(500).end()));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    this.server = server;
    this.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  }

  stop(): void {
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = null;
    this.callers.clear();
  }

  /** Let one conversation in. `caller` is asked at each call, since what woke the conversation changes. */
  open(caller: () => ToolCaller): ToolAccess & { close(): void } {
    const token = randomBytes(32).toString("base64url");
    this.callers.set(token, caller);
    return { name: TOOL_SERVER_NAME, url: this.url, token, close: () => void this.callers.delete(token) };
  }

  private async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const reply = (status: number, body?: unknown) => void res.writeHead(status, body === undefined ? {} : { "content-type": "application/json" }).end(body === undefined ? undefined : JSON.stringify(body));
    const caller = this.callers.get((req.headers.authorization ?? "").replace(/^Bearer /i, ""));
    if (!caller) return reply(401, { error: "Not a conversation of this computer." });
    if (req.method !== "POST") return reply(405);
    let message: Json;
    try {
      message = JSON.parse(await readBody(req)) as Json;
    } catch {
      return reply(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "The body is not JSON." } });
    }
    // A notification has no id, and no answer.
    if (message.id === undefined) return reply(202);
    const params = (message.params ?? {}) as Json;
    const result = await this.run(String(message.method), params, caller());
    reply(200, { jsonrpc: "2.0", id: message.id, ...(result ? { result } : { error: { code: -32601, message: "Method not found" } }) });
  }

  private async run(method: string, params: Json, caller: ToolCaller): Promise<Json | null> {
    switch (method) {
      case "initialize":
        return {
          protocolVersion: VERSIONS.includes(String(params.protocolVersion)) ? params.protocolVersion : VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: TOOL_SERVER_NAME, version: "1" },
        };
      case "ping":
        return {};
      case "tools/list":
        return { tools: await toolsFor(caller, this.hooks) };
      case "tools/call": {
        const { text, isError } = await callTool(String(params.name), (params.arguments ?? {}) as Json, caller, this.hooks);
        return { content: [{ type: "text", text }], isError };
      }
      default:
        return null;
    }
  }
}
