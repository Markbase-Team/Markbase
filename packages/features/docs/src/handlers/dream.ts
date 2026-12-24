import { answerFailure } from "@markbase/shared/failure";
import { sendNudges } from "@markbase/server/nudges";
import { saveLocalAgents } from "@markbase/server/api-keys";
import { AGENT_NAMES, agentProblem, isLocalAgentId, type DreamReply, type LocalAgent } from "@markbase/shared/agents";
import { callerFromHeaders } from "@markbase/shared/auth";
import { isJsonObject, type Json, type JsonObject } from "@markbase/shared/json";
import { accountOf, KNOWLEDGE, PRIVATE_FOLDER, type DocDream, type VaultDream } from "@markbase/shared/docs";
import { answerDreamWork, checkDream, docDreamOf, dreamRunners, startDream, takeDreamWork, zerothConfigured } from "../server";
import { endpoint } from "./define";
import { json } from "./respond";
import { ownVault, vaultIn } from "./vaults";

// The dream, as the app's screens ask for it: a vault's owner starts one, and
// whoever is in the vault sees how it is going. Not offered to agents: a dream costs money, and which
// documents it reads is where a person put them (all but the Private folder).

/** How the dream is going, and what its owner can run the next one on. */
async function dreamFor(vaultId: string, owner: string | null): Promise<VaultDream> {
  const status = await checkDream(vaultId);
  return { available: true, ...status, runners: owner && status.state !== "running" ? await dreamRunners(owner) : null };
}

/** The body, or an empty one. */
async function bodyOf(req: Request): Promise<JsonObject> {
  const body = (await req.json().catch(() => null)) as Json;
  return isJsonObject(body) ? body : {};
}

// GET — how the vault's dream is going. Saves the pages of a run that has ended.
// `?agents=ask`: the Dream window has just opened, so the owner's computers are
// asked which agents they have. They answer in the next few seconds.
export const vaultDreamEndpoint = endpoint({
  id: "docs_vaultDream",
  method: "GET",
  path: "/vaults/:id/dream",
  capability: null,
  scope: "read",
  summary: "How a vault's dream is going",
  humanOnly: true,
  why: "Progress for the app's Dream window; an agent reads the files the dream leaves.",
}, async (req, { id }, a) => {
  const found = await vaultIn(id, a.actor.userId);
  if ("error" in found) return found.error;
  if (!zerothConfigured()) return json({ available: false } satisfies VaultDream);
  try {
    const owner = found.role === "owner" ? a.actor.userId : null;
    if (owner && new URL(req.url).searchParams.get("agents") === "ask") await sendNudges([owner], "agents");
    return json(await dreamFor(id, owner));
  } catch (e) {
    return answerFailure("docs_vaultDream", e, { kind: "upstream" });
  }
});

// POST — start one, on `agent` (one of the owner's) or on the server's own
// model when it is null or left out. A run in progress is left to go on.
export const startDreamEndpoint = endpoint({
  id: "docs_startDream",
  method: "POST",
  path: "/vaults/:id/dream",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  summary: "Start a vault's dream",
  humanOnly: true,
  why: "A dream costs money, so a person starts it.",
}, async (req, { id }, a) => {
  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;
  if (!zerothConfigured()) return json({ error: "This instance has no dream set up." }, 404);
  try {
    const { agent = null } = await bodyOf(req);
    if (agent !== null && (typeof agent !== "string" || !isLocalAgentId(agent))) return json({ error: "A dream cannot run on that agent." }, 400);
    const runners = await dreamRunners(a.actor.userId);
    if (agent === null && !runners.server) return json({ error: "Pick the agent the dream runs on." }, 409);
    const picked = runners.agents.find((r) => r.agent === agent);
    const problem = picked && agentProblem(picked);
    if (problem) return json({ error: `${AGENT_NAMES[agent!]} cannot be used now. ${problem}.` }, 409);
    if (!(await startDream(own.vault, agent))) return json({ error: `There is nothing in ${KNOWLEDGE} to read. Write something, or move a document out of ${PRIVATE_FOLDER}, first.` }, 409);
    return json(await dreamFor(id, a.actor.userId), 202);
  } catch (e) {
    return answerFailure("docs_startDream", e, { kind: "upstream" });
  }
});

/** The id Zeroth gives a question. It goes into a path there, so nothing else is let through. */
const QUESTION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const isQuestionId = (id: Json | undefined): id is string => typeof id === "string" && QUESTION_ID.test(id);
/** Most questions one computer has in hand, which is also Zeroth's limit. */
const MAX_HELD = 16;

/** The list a computer sent of its agents, without what is not one. */
function agentsIn(value: Json | undefined): LocalAgent[] {
  if (!Array.isArray(value)) return [];
  const text = (v: Json | undefined) => (typeof v === "string" ? v.slice(0, 200) : null);
  const agents = new Map<string, LocalAgent>();
  for (const a of value) {
    if (isJsonObject(a) && typeof a.agent === "string" && isLocalAgentId(a.agent)) agents.set(a.agent, { agent: a.agent, version: text(a.version), problem: text(a.problem), ...(a.signIn === true && a.problem && { signIn: true }) });
  }
  return [...agents.values()];
}

// POST — a computer says which agents it has, and takes the questions of the
// owner's dreams that run on them. Answered by packages/platform/local's dream helper.
export const takeDreamWorkEndpoint = endpoint({
  id: "docs_takeDreamWork",
  method: "POST",
  path: "/dreams/work",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  summary: "Take the questions of a dream that runs on this computer's agent",
  humanOnly: true,
  why: "The desktop app and `markbase start` ask for this on their own; it is not something an agent decides to do.",
}, async (req, _params, a) => {
  const body = await bodyOf(req);
  const { holding = [], take = 0 } = body;
  if (!Array.isArray(holding) || typeof take !== "number" || !Number.isInteger(take) || take < 0 || take > MAX_HELD) return json({ error: "holding must be a list, and take a whole number up to 16." }, 400);
  const held = holding.flatMap((h) => (isJsonObject(h) && isQuestionId(h.id) && typeof h.vault === "string" ? [{ id: h.id, vault: h.vault }] : [])).slice(0, MAX_HELD);
  if (!zerothConfigured()) return json({ available: false, active: false, questions: [] });
  const agents = agentsIn(body.agents);
  try {
    const caller = callerFromHeaders(req.headers);
    if (body.fresh === true && caller?.via === "api_key") await saveLocalAgents(caller.key.id, caller.ownerId, agents);
    return json({ available: true, ...(await takeDreamWork(a.actor.userId, agents, held, take)) });
  } catch (e) {
    return answerFailure("docs_takeDreamWork", e, { kind: "upstream" });
  }
});

// POST — an agent's answer to one question, or why there is none.
export const answerDreamWorkEndpoint = endpoint({
  id: "docs_answerDreamWork",
  method: "POST",
  path: "/dreams/work/:id",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  summary: "Answer a question of a dream",
  humanOnly: true,
  why: "The desktop app and `markbase start` send this on their own; it is not something an agent decides to do.",
}, async (req, { id }, a) => {
  const body = await bodyOf(req);
  if (!isQuestionId(id) || typeof body.vault !== "string") return json({ error: "Nothing waits for this answer." }, 404);
  const own = await ownVault(body.vault, a.actor.userId);
  if ("error" in own) return own.error;
  let reply: DreamReply;
  if (typeof body.error === "string") reply = { error: body.error, stop: body.stop === true };
  else if (body.answer !== undefined) reply = { answer: body.answer };
  else return json({ error: "Send an answer, or an error." }, 400);
  if (!zerothConfigured()) return json({ error: "Nothing waits for this answer." }, 404);
  try {
    const refused = await answerDreamWork(own.vault.id, id, reply);
    return refused ? json({ error: refused.error }, refused.status) : json({ ok: true });
  } catch (e) {
    return answerFailure("docs_answerDreamWork", e, { kind: "upstream" });
  }
});

// GET — whether the dream wrote this document, and where it is.
export const docDreamEndpoint = endpoint({
  id: "docs_docDream",
  method: "GET",
  path: "/docs/:id/dream",
  capability: "owner",
  scope: "read",
  summary: "Whether the dream wrote this document, or reads it",
  humanOnly: true,
  why: "What the app shows under a document; an agent sees where a document is in the list.",
}, async (_req, { id }, auth) => {
  const { author, ...dream } = await docDreamOf(id);
  // With no dream, where a document is still says whether its team can open it.
  if (!zerothConfigured() && dream.kind !== "team") return json({ available: false } satisfies DocDream);
  return json({ available: true, ...dream, mine: author === accountOf(auth.actor) } satisfies DocDream);
});
