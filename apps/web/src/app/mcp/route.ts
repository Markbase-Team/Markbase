import { NextResponse } from "next/server";
import { flagsFor } from "@markbase/server/flags";
import { agentTools, everyAgentTool } from "@markbase/shared/docs/agent-tools";
import { EMBED_TOOLS, appApp } from "@markbase/shared/docs/apps/app-app";
import { SETTLE_CONFLICT_TOOL, changesApp } from "@markbase/shared/docs/apps/changes-app";
import { docApp } from "@markbase/shared/docs/apps/doc-app";
import { startApp } from "@markbase/shared/docs/apps/start-app";
import { CONTEXT_REQUEST_HEADER } from "@markbase/shared/analytics/user-analytics";
import { MCP_PROMPTS, instructionsWith, parseVaultOverviewSource, vaultOverview } from "@markbase/shared/docs/onboarding";
import { forwardedCaller, offersToken } from "@markbase/server/caller";
import { signInChallenge } from "@markbase/server/mcp-oauth";
import { toolRequest, type Json } from "@markbase/shared/endpoint-tools";
import {
  MCP_SESSION_HEADER,
  answerMcp,
  clientNameIn,
  clientNameOf,
  isModernMcpMessage,
  mcpHeaderMismatch,
  mcpHttpStatus,
  sessionIdFor,
  type JsonObject,
  type McpHost,
} from "@markbase/shared/mcp-http";
import { isJsonObject } from "@markbase/shared/json";
import { authenticateAgent } from "@/lib/agent-auth";
import { openPageUrl } from "@markbase/shared/instance";
import { claudeCardHost, embedEnabled, maySignInFrame } from "@/lib/embed";
import { instanceUrl } from "@/lib/instance-url";
import { noteMcpEvent } from "@/lib/user-analytics";

export const runtime = "nodejs";

// The hosted MCP server: the document tools at a URL, for an agent that cannot
// run `npx @markbase/cli mcp` — a chat app, a browser, a machine without Node.
// It is the same server (@markbase/shared/mcp-http) with the same tools; only
// the way in differs.
//
// A tool call is answered by calling this deployment's own API with the
// caller's key, exactly as the local server does from the agent's machine. It
// is a second request on purpose: the API's gate (src/proxy.ts) is the one
// place a caller is checked and capped, and a call made in-process would go
// round it.
//
// Streamable HTTP, stateless: every POST is answered with JSON, and there is
// no stream to hold open, so an idle agent costs nothing.
//
// Both eras of the protocol (see answerMcp): a 2026-07-28 request names its
// revision in `_meta`, mirrors its method and name into headers, and is told
// "not here" with 404 and "not like that" with 400; an earlier one opens with
// `initialize` and gets a session id that carries its name.

const CORS: { [name: string]: string } = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": `Authorization, Content-Type, X-Api-Key, ${MCP_SESSION_HEADER}, Mcp-Protocol-Version, Mcp-Method, Mcp-Name`,
  "Access-Control-Expose-Headers": `${MCP_SESSION_HEADER}, WWW-Authenticate`,
  "Access-Control-Max-Age": "86400",
};

/** How long a connection waits for the account's vault overview before going without it. */
const OVERVIEW_WAIT_MS = 1500;

/**
 * The account's vault overview (see vaultOverview), read from this
 * deployment's own API with the caller's key, the way a tool call is. Marked
 * as gathering context, so the read is not recorded as the agent doing
 * something. Null when it cannot be had in time: the agent then connects with
 * the plain instructions, never not at all.
 */
async function overviewFor(origin: string, credentials: { [name: string]: string }): Promise<string | null> {
  try {
    const res = await fetch(`${origin}/api/v1/docs/start`, {
      headers: { ...credentials, [CONTEXT_REQUEST_HEADER]: "1" },
      signal: AbortSignal.timeout(OVERVIEW_WAIT_MS),
    });
    if (!res.ok) return null;
    const source = parseVaultOverviewSource(await res.json());
    return source ? vaultOverview(source) : null;
  } catch {
    return null;
  }
}

/** Whether these messages include the client's hello, the one answer that carries instructions. */
function saysHello(messages: Json[]): boolean {
  return messages.some((m) => isJsonObject(m) && (m.method === "initialize" || m.method === "server/discover"));
}

function refusal(status: number, message: string, headers: { [name: string]: string } = {}): NextResponse {
  return NextResponse.json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message } },
    { status, headers: { ...CORS, ...headers } }
  );
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

// No stream is offered (GET) and there is no session to end (DELETE); the
// protocol's answer to both is 405.
function notOffered() {
  return new NextResponse(null, { status: 405, headers: { ...CORS, Allow: "POST, OPTIONS" } });
}
export const GET = notOffered;
export const DELETE = notOffered;

export async function POST(req: Request) {
  // A key, never the browser's cookie: this URL is reachable from any page a
  // signed-in person has open, and a cookie would let that page act as them.
  // A client with no key is told where to sign in (see @markbase/server/mcp-oauth);
  // one that can only send a key is told the same thing in words.
  if (!offersToken(req)) {
    return refusal(401, "Sign in, or send 'Authorization: Bearer <api_key>'. Keys are made in the dashboard, under API keys.", {
      "WWW-Authenticate": signInChallenge(await instanceUrl()),
    });
  }
  const caller = await authenticateAgent(req, "read");
  if (!caller.ok) {
    return refusal(
      caller.status,
      caller.error,
      caller.status === 401 ? { "WWW-Authenticate": signInChallenge(await instanceUrl(), true) } : {}
    );
  }

  let body: Json;
  try {
    body = await req.json();
  } catch {
    return refusal(400, "The body is not JSON.");
  }

  const origin = new URL(req.url).origin;
  const credentials: { [name: string]: string } = {};
  for (const name of ["authorization", "x-api-key"]) {
    const value = req.headers.get(name);
    if (value) credentials[name] = value;
  }
  const messages = Array.isArray(body) ? body : [body];
  // 2026-07-28 sends one message per POST, and its headers have to say what
  // the body says.
  const modern = messages.some(isModernMcpMessage);
  if (modern) {
    if (Array.isArray(body)) {
      return NextResponse.json(
        { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Send one message per request." } },
        { status: 400, headers: CORS }
      );
    }
    const mismatch = mcpHeaderMismatch(body, (name) => req.headers.get(name));
    if (mismatch) return NextResponse.json(mismatch, { status: 400, headers: CORS });
  }
  const named = messages.map(clientNameIn).find((n) => n !== null) ?? null;
  const clientName = named ?? clientNameOf(req.headers.get(MCP_SESSION_HEADER));

  // Where a card's "Open in Markbase" goes: this instance's /open page, which
  // tries the desktop app and falls back to the website. Built here because
  // the address is the shell's to know.
  const instance = await instanceUrl();
  const documentsUrl = openPageUrl(instance);
  const docUrlPrefix = `${openPageUrl(instance)}?doc=`;

  // The instructions name the account's vaults, so an agent knows where
  // earlier work is before it is asked. Read only for the hello: every other
  // request goes without it.
  const overview = saysHello(messages) ? await overviewFor(origin, credentials) : null;

  // Offered only to a connection the hand-off will sign in: a key with less
  // than full access keeps the plain cards.
  const embed = embedEnabled() && maySignInFrame(caller);
  // The cards that frame the app get a fixed sandbox host, the one the app
  // names in frame-ancestors (next.config.ts). It is derived from this
  // server's URL, which is how Claude derives it.
  const cardHost = claudeCardHost(`${new URL(documentsUrl).origin}/mcp`);

  // Which tools are on offer depends on the account's flags, which are asked for
  // only when the tools are listed. A call finds its tool among all of them, and
  // the API refuses one that is not for this account.
  const lists = messages.some((m) => isJsonObject(m) && m.method === "tools/list");
  const tools = lists ? agentTools(await flagsFor(caller.ownerId)) : everyAgentTool();

  const host: McpHost = {
    name: "markbase-docs",
    version: "1.0.0",
    title: "Markbase",
    websiteUrl: instance,
    // The mark an agent's app shows beside the server's name (ChatGPT's
    // composer chip, its plugin list). Served by this instance, so a
    // self-hosted one names its own files.
    icons: [
      { src: `${instance}/mcp-icon.png`, mimeType: "image/png", sizes: ["256x256"], theme: "light" },
      { src: `${instance}/mcp-icon-dark.png`, mimeType: "image/png", sizes: ["256x256"], theme: "dark" },
    ],
    // The embed experiment (docs/embed-proof.md) adds the real app, full page,
    // as a card and its two tools — only while it is switched on.
    // The change card's own tool is listed for the card only.
    tools: () => [...tools, SETTLE_CONFLICT_TOOL, ...(embed ? EMBED_TOOLS : [])],
    instructions: instructionsWith(overview),
    // In an app that shows cards (Claude), a document, the changes made to
    // one and the "where to begin" answer are drawn in the conversation.
    // Everywhere else the same tools answer with the same text.
    apps: [
      docApp(docUrlPrefix, embed ? new URL(documentsUrl).origin : undefined, cardHost),
      startApp({ docUrlPrefix, documentsUrl }),
      changesApp(docUrlPrefix),
      ...(embed ? [appApp(new URL(documentsUrl).origin, cardHost)] : []),
    ],
    prompts: MCP_PROMPTS,
    // What the client asked of this server itself. A tool call that reaches a
    // tool is recorded by the API that answers it, not here.
    onEvent: (event, asked) => noteMcpEvent(forwardedCaller(caller), clientName, event, asked),
    async call(tool, args: JsonObject) {
      const request = toolRequest(tool, args);
      const headers: { [name: string]: string } = { ...credentials };
      if (clientName) headers["X-MCP-Client"] = clientName;
      // Every call through this server, named client or not: the API answers
      // an agent leaner than the editor (see docs_readDoc).
      headers["X-MCP-Request"] = "1";
      if (request.body !== undefined) headers["content-type"] = "application/json";
      const res = await fetch(`${origin}/api/v1${request.path}`, {
        method: request.method,
        headers,
        body: request.body,
      });
      return { ok: res.ok, status: res.status, body: await res.text() };
    },
  };

  const answers: JsonObject[] = [];
  for (const message of messages) {
    const answer = await answerMcp(message, host);
    if (answer) answers.push(answer);
  }

  const headers: { [name: string]: string } = { ...CORS };
  // 2026-07-28 has no sessions: its client says its name on every request.
  if (named && !modern) headers[MCP_SESSION_HEADER] = sessionIdFor(named);
  // Notifications only: accepted, and nothing to say.
  if (answers.length === 0) return new NextResponse(null, { status: 202, headers });
  if (Array.isArray(body)) return NextResponse.json(answers, { headers });
  return NextResponse.json(answers[0], { status: mcpHttpStatus(answers[0], modern), headers });
}
