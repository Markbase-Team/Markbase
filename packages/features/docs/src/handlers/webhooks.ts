import { addDocEvents, createWebhook, getVault, getWebhook, isWebhookSource, linkEvent, listWebhooks, touchWebhook, userOwnsVault, WEBHOOK_ADAPTERS, WEBHOOK_SOURCES, type NewDocEvent, type WebhookRow } from "../server";
import type { WebhookConnection } from "@markbase/shared/docs";
import { endpoint, selfCheckedEndpoint } from "./define";
import { json } from "./respond";
import { vaultNamed } from "./vault-named";

// Webhooks: where a tool tells Markbase what happened, so it lands on the
// timeline of the documents it is about with the tool's own time. A vault's
// owner makes one per source (GitHub, Grafana OnCall) and gets a URL and a
// secret to paste into the tool; the receiver checks each delivery against
// that secret, reads the events in it (server/webhook-sources.ts), links
// them to documents (server/resolve-events.ts) and keeps them
// (server/doc-events.ts). Design: "Doc Timeline Panel" in the Markbase vault.

/** The URL a tool is given, on the API that answered this request. */
function receiverUrl(req: Request, hook: Pick<WebhookRow, "source" | "id">): string {
  return `${new URL(req.url).origin}/api/v1/webhooks/${hook.source}/${hook.id}`;
}

function shown(req: Request, hook: WebhookRow): WebhookConnection {
  return { id: hook.id, source: hook.source, vault_id: hook.vault_id, repository: hook.repository, url: receiverUrl(req, hook), created_at: hook.created_at, last_received_at: hook.last_received_at };
}

/** "owner/name", as GitHub writes a repository's full name. */
const REPOSITORY_RE = /^[\w.-]+\/[\w.-]+$/;

/**
 * The repository a GitHub webhook is for, from the body: absent keeps what the
 * webhook has, null or "" clears it, anything else must be "owner/name".
 */
function repositoryOf(body: { repository?: string | null }, source: string): { repository: string | null | undefined } | { error: string } {
  if (body.repository === undefined) return { repository: undefined };
  if (source !== "github") return { error: "repository is for a GitHub webhook" };
  if (body.repository === null) return { repository: null };
  if (typeof body.repository !== "string") return { error: "repository should be text, like owner/name" };
  const repository = body.repository.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "").replace(/\.git$/, "");
  if (repository === "") return { repository: null };
  if (!REPOSITORY_RE.test(repository)) return { error: "repository should be owner/name" };
  return { repository };
}

// POST { vault_id, source, repository? } — make the webhook for a source in one of your vaults, or give it a new secret.
export const createWebhookEndpoint = endpoint({
  id: "docs_createWebhook",
  method: "POST",
  path: "/docs/webhooks",
  capability: null,
  scope: "write",
  params: [
    { name: "vault_id", type: "string", required: true, description: "One of your vaults." },
    { name: "source", type: "string", required: true, description: `The tool: ${WEBHOOK_SOURCES.join(" or ")}.` },
    { name: "repository", type: "string", description: "GitHub only: the repository the webhook is for, as owner/name. Left out, an existing webhook keeps its repository." },
  ],
  summary: "Create a webhook: GitHub or Grafana OnCall send events to a vault's timelines",
  openWorld: true,
  skill: {
    whenToUse:
      "To put merged pull requests or incidents on the timelines of the documents they are about. Gives the URL and secret to paste into the tool; the secret is shown once, and asking again makes a new one. A person does the same under the vault's settings, Webhooks.",
    input: "{ vault_id, source: github | grafana, repository? }",
    output: "{ id, source, vault_id, repository, url, secret, created, how }",
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' -d '{"vault_id":"'$VAULT'","source":"github","repository":"acme/api"}' "$BASE/docs/webhooks"`,
  },
}, async (req, _params, a) => {
  let body: { vault_id?: string; source?: string; repository?: string | null } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (typeof body.vault_id !== "string" || !body.vault_id) return json({ error: "vault_id is required" }, 400);
  if (!isWebhookSource(body.source)) return json({ error: `source is one of ${WEBHOOK_SOURCES.join(", ")}` }, 400);
  const repo = repositoryOf(body, body.source);
  if ("error" in repo) return json({ error: repo.error }, 400);
  const vault = await vaultNamed(body.vault_id, a.actor.userId);
  if ("error" in vault) return vault.error;
  if (!(await userOwnsVault(vault.id, a.actor.userId))) return json({ error: "Not your vault" }, 404);
  const { webhook, secret, created } = await createWebhook({ vaultId: vault.id, ownerId: a.actor.userId, source: body.source, repository: repo.repository });
  return json({ ...shown(req, webhook), secret, created, how: WEBHOOK_ADAPTERS[body.source].howToAuthenticate }, created ? 201 : 200);
});

// GET ?vault= — your webhooks, without their secrets.
export const listWebhooksEndpoint = endpoint({
  id: "docs_listWebhooks",
  method: "GET",
  path: "/docs/webhooks",
  capability: null,
  scope: "read",
  params: [{ name: "vault", type: "string", description: "Only this vault's." }],
  summary: "List the webhooks your vaults take events from",
}, async (req, _params, a) => {
  const vault = new URL(req.url).searchParams.get("vault");
  const hooks = await listWebhooks(a.actor.userId, vault);
  return json({ webhooks: hooks.map((h) => shown(req, h)) });
});

// POST — a delivery from the tool. Public, checked against the webhook's own secret.
export const receiveWebhookEndpoint = selfCheckedEndpoint({
  id: "docs_receiveWebhook",
  method: "POST",
  path: "/webhooks/:source/:id",
  capability: null,
  scope: "write",
  summary: "Take a delivery from a tool (the URL a webhook was made with)",
  humanOnly: true,
  why: "A tool's delivery, proven by the webhook's secret, never a person's or an agent's call; an agent makes webhooks with docs_createWebhook.",
}, "The caller is the tool the webhook was made for, proven by the webhook's secret the way that tool carries one (a GitHub signature, a bearer token); no account is behind the call.", async (req, { source, id }) => {
  if (!isWebhookSource(source)) return json({ error: `No such source: ${source}` }, 404);
  const hook = await getWebhook(id);
  if (!hook || hook.source !== source) return json({ error: "No such webhook." }, 404);
  const raw = await req.text();
  const adapter = WEBHOOK_ADAPTERS[source];
  if (!adapter.authenticate(req.headers, raw, hook.secret)) return json({ error: "The delivery isn't signed with this webhook's secret." }, 401);
  const parsed = adapter.parse(req.headers, raw);
  if ("error" in parsed) return json({ error: parsed.error }, 400);
  await touchWebhook(hook.id);
  if ("ignored" in parsed) return json({ ignored: parsed.ignored }, 202);
  const vault = await getVault(hook.vault_id);
  if (!vault) return json({ error: "The webhook's vault is gone." }, 410);
  const rows: NewDocEvent[] = [];
  for (const event of parsed.events) {
    for (const link of await linkEvent(event, vault)) {
      rows.push({ vaultId: vault.id, docId: link.docId, source, event, fields: link.fields, linkReason: link.reason, linkDetail: link.detail });
    }
  }
  const kept = await addDocEvents(rows);
  return json({
    received: parsed.events.length,
    linked: rows.length,
    kept,
    documents: rows.map((r) => ({ id: r.docId, kind: r.event.kind, reason: r.linkReason })),
  });
});
