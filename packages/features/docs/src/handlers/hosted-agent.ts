import { callerFromHeaders } from "@markbase/shared/auth";
import { FILE_KINDS, plainName, type FileKind } from "@markbase/agent/core/files";
import { HOSTED_FILE_BYTES, HOSTED_FILE_TYPES, HOSTED_MESSAGE_LIMIT, HOSTED_SAYS, type HostedEvent, type HostedFile, type HostedRefusal } from "@markbase/shared/docs";
import { isJsonObject, type Json, type JsonObject } from "@markbase/shared/json";
import { isDesktopKey } from "@markbase/server/api-keys";
import { instanceUrlOf } from "@markbase/server/instance-url";
import { askHostedAgent, hasHostedAgent, hostedAllowance, hostedDoc, hostedModels, hostedTranscript, hostedWorkerOf, listHostedChats, noteHostedChatDoc, runHostedTool, stopHostedAgent, type HostedStart } from "../server";
import { endpoint, selfCheckedEndpoint } from "./define";
import { json } from "./respond";
import { vaultIn } from "./vaults";

// Markbase's Claude, for the page: what an account has of it, asking it, and
// the conversations so far. And for the service its model runs in: doing what
// the model called for (server/hosted-agent.ts).

const WHY = "Markbase's own agent, in the panel of its page; an agent that calls the API is one already.";

/** Only the person asks it, from the website or our app: an agent's key must not use up their requests. */
async function fromThePerson(req: Request): Promise<boolean> {
  const caller = callerFromHeaders(req.headers);
  return caller?.via === "session" || (caller?.via === "api_key" && (await isDesktopKey(caller.key.id)));
}

/** The vault, when this is the person and they are in it. */
async function theirVault(req: Request, vault: string, userId: string): Promise<Response | null> {
  if (!(await fromThePerson(req))) return json({ error: "Only the person can use this, not their agents." }, 403);
  if (!hasHostedAgent()) return json({ error: "This Markbase has no agent of its own." }, 404);
  const found = await vaultIn(vault, userId);
  return "error" in found ? found.error : null;
}

async function bodyOf(req: Request): Promise<JsonObject> {
  const body = (await req.json().catch(() => null)) as Json;
  return isJsonObject(body) ? body : {};
}

// GET: what they have of it, and their conversations.
export const claudeEndpoint = endpoint({
  id: "docs_claude",
  method: "GET",
  path: "/vaults/:id/claude",
  capability: null,
  scope: "read",
  params: [{ name: "doc", type: "string", description: "Only the conversations about this document." }],
  summary: "What an account has of Markbase's Claude, its conversations, and the models to choose from",
  humanOnly: true,
  why: WHY,
}, async (req, { id }, a) => {
  const no = await theirVault(req, id, a.actor.userId);
  if (no) return no;
  const doc = new URL(req.url).searchParams.get("doc") ?? undefined;
  const [allowance, chats, models] = await Promise.all([hostedAllowance(a.actor.userId), listHostedChats(a.actor.userId, id, doc), hostedModels()]);
  return json({ allowance, chats, models });
});

const REFUSED: Record<Extract<HostedStart, { refused: string }>["refused"], { error: string; status: number }> = {
  used: { error: HOSTED_SAYS.used, status: 402 },
  busy: { error: HOSTED_SAYS.busy, status: 503 },
  running: { error: HOSTED_SAYS.running, status: 409 },
  no_chat: { error: "That conversation is gone. Start a new one.", status: 404 },
  model: { error: HOSTED_SAYS.model, status: 400 },
  none: { error: "This Markbase has no agent of its own.", status: 404 },
};

/** The events as lines, for whoever reads them, for as long as they do. */
function asLines(events: ReadableStream<HostedEvent>): Response {
  const encoder = new TextEncoder();
  const lines = events.pipeThrough(new TransformStream<HostedEvent, Uint8Array>({ transform: (event, out) => out.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)) }));
  // no-transform: nothing on the way may gather it up to compress it.
  return new Response(lines, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
}

/** Files in one request: the stills of a few videos. */
const MOST_FILES = 60;
const MOST_ATTACHED = 10;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** What goes with the message, or null when it is not what the page sends. */
function filesIn(files: Json | undefined, attached: Json | undefined): { files: HostedFile[]; attached: { name: string; kind: FileKind }[] } | null {
  if (files === undefined && attached === undefined) return { files: [], attached: [] };
  if (!Array.isArray(files) || !Array.isArray(attached) || files.length > MOST_FILES || attached.length > MOST_ATTACHED) return null;
  const shown = files.flatMap((f) => (isJsonObject(f) && typeof f.mediaType === "string" && HOSTED_FILE_TYPES.includes(f.mediaType) && typeof f.data === "string" && BASE64.test(f.data) ? [{ mediaType: f.mediaType, data: f.data }] : []));
  const named = attached.flatMap((f) => {
    const kind = isJsonObject(f) ? FILE_KINDS.find((k) => k === f.kind) : undefined;
    return kind && isJsonObject(f) && typeof f.name === "string" ? [{ name: plainName(f.name).slice(0, 200), kind }] : [];
  });
  return shown.length === files.length && named.length === attached.length ? { files: shown, attached: named } : null;
}

// POST: ask it. The answer is a stream (HostedEvent), and goes on if the page is closed.
export const askClaudeEndpoint = endpoint({
  id: "docs_askClaude",
  method: "POST",
  path: "/vaults/:id/claude",
  capability: null,
  scope: "write",
  params: [
    { name: "message", type: "string", required: true, description: "What they typed." },
    { name: "prompt", type: "string", description: "What the agent is told, when more goes with it." },
    { name: "chat", type: "string", description: "The conversation to go on with." },
    { name: "doc", type: "string", description: "The document open on the page." },
    { name: "model", type: "string", description: "The id of the model to answer with. Without one, the first of the list." },
    { name: "files", type: "json", description: "What the model is shown of the files that go with it: images and PDFs, as {mediaType, data} in base64." },
    { name: "attached", type: "json", description: "Those files as the conversation shows them: {name, kind}." },
  ],
  summary: "Ask Markbase's Claude",
  humanOnly: true,
  why: WHY,
}, async (req, { id }, a) => {
  const { userId } = a.actor;
  const no = await theirVault(req, id, userId);
  if (no) return no;
  const { message, prompt = message, chat, doc, model, ...rest } = await bodyOf(req);
  const given = filesIn(rest.files, rest.attached);
  if (!given) return json({ error: "files must be images or PDFs, with their names in attached" }, 400);
  if (given.files.reduce((n, f) => n + (f.data.length * 3) / 4, 0) > HOSTED_FILE_BYTES + 1024) return json({ error: `Those files are too big: they can be ${HOSTED_FILE_BYTES / (1024 * 1024)} MB together.` }, 413);
  if (typeof message !== "string" || (!message.trim() && given.attached.length === 0) || typeof prompt !== "string") return json({ error: "message (a string) required" }, 400);
  if ((chat !== undefined && typeof chat !== "string") || (doc !== undefined && typeof doc !== "string") || (model !== undefined && typeof model !== "string")) return json({ error: "chat, doc and model must be strings" }, 400);
  if (prompt.length > HOSTED_MESSAGE_LIMIT || message.length > HOSTED_MESSAGE_LIMIT) {
    return json({ error: `That message is too long: it can be up to ${HOSTED_MESSAGE_LIMIT.toLocaleString("en-US")} characters.` }, 413);
  }
  const open = doc ? await hostedDoc({ userId, vaultId: id }, doc) : null;
  const started = await askHostedAgent({ userId, vaultId: id, chatId: chat, message, prompt, model, ...given, ...(open && { doc: open }), toolsUrl: `${instanceUrlOf(req.headers)}/api/v1/claude/tools` });
  if (!("refused" in started)) return asLines(started.events);
  const { error, status } = REFUSED[started.refused];
  const allowance = await hostedAllowance(userId);
  return json({ error, ...(allowance && { allowance }) } satisfies HostedRefusal, status);
});

// POST: stop what it is doing for them.
export const stopClaudeEndpoint = endpoint({
  id: "docs_stopClaude",
  method: "POST",
  path: "/vaults/:id/claude/stop",
  capability: null,
  scope: "write",
  summary: "Stop what Markbase's Claude is doing",
  humanOnly: true,
  why: WHY,
}, async (req, { id }, a) => {
  const no = await theirVault(req, id, a.actor.userId);
  if (no) return no;
  await stopHostedAgent(a.actor.userId);
  return json({ ok: true });
});

// GET: one conversation.
export const claudeChatEndpoint = endpoint({
  id: "docs_claudeChat",
  method: "GET",
  path: "/vaults/:id/claude/chats/:chat",
  capability: null,
  scope: "read",
  summary: "One conversation with Markbase's Claude",
  humanOnly: true,
  why: WHY,
}, async (req, { id, chat }, a) => {
  const no = await theirVault(req, id, a.actor.userId);
  if (no) return no;
  const turns = await hostedTranscript(a.actor.userId, id, chat);
  return turns ? json({ turns }) : json({ error: "No such conversation." }, 404);
});

// POST: do what the model called for. The service calls it, with the key of the request it is answering.
export const claudeToolEndpoint = selfCheckedEndpoint({
  id: "docs_claudeTool",
  method: "POST",
  path: "/claude/tools",
  capability: null,
  scope: "write",
  summary: "Do what Markbase's Claude called for",
  humanOnly: true,
  why: "For the service its model runs in, with the key of one request; an agent has these calls under their own names.",
}, "The caller is a request to the hosted agent that is running, proven by the key it was started with; no account signed the call.", async (req) => {
  const key = req.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1];
  const worker = key ? await hostedWorkerOf(key) : null;
  if (!worker) return json({ error: "This key does not work for anyone (any more)." }, 401);
  const { name, input } = await bodyOf(req);
  if (typeof name !== "string") return json({ error: "name and input required" }, 400);
  const { changed, ...answer } = await runHostedTool({ ...worker, headers: req.headers }, name, input);
  if (changed && worker.chatId) await noteHostedChatDoc(worker.userId, worker.vaultId, worker.chatId, changed);
  return json(answer);
});
