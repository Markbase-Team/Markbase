import {
  accountOf,
  getMarkdown,
  parseViewSpec,
  requiredProperties,
  resolveValues,
  runView,
  setMarkdown,
  withFrontmatterField,
  type JSONValue,
  type ViewContext,
  type ViewRow,
  type ViewSpec,
} from "@markbase/shared/docs";
import {
  editDocCrdt,
  findSavedView,
  listSavedViews,
  queryDocuments,
  readDocCrdt,
  saveView,
  isInVault,
  roomForDocument,
  teamDocs,
  ensureDefaultVault,
  type SignedInActor,
} from "../server";
import { requireDocCapability } from "./actor";
import { endpoint } from "./define";
import { docLink } from "./doc-link";
import { json } from "./respond";
import { vaultNamed } from "./vault-named";

// Properties, views and updates by view: the general tools doc types are
// made of (design: "Doc types v2" in the Markbase vault). Nothing here is
// about one kind of document. A todo list is documents with a `due`, and
// "today" a view of them; "what a commit affects" is a view that matches
// `covers` against the commit's files, and flagging those documents for
// review is setting properties on what that view returns.
//
// Views are evaluated when asked for: a change to a property, or to the view,
// is in the next answer.

/** The most candidates one query looks at; a view over more says it was cut short. */
const MAX_CANDIDATES = 2000;
/** The most documents one update by view changes. */
const MAX_UPDATES = 200;

/** Who `$me` is: a person by account, an agent by tool. */
function meOf(actor: SignedInActor): string {
  return actor.kind === "agent" ? `agent:${actor.agent?.tool ?? actor.name}` : `human:${actor.userId}`;
}

/** A time zone name Intl knows, or null. */
function timeZoneOrNull(tz: unknown): string | null {
  if (typeof tz !== "string" || !tz) return null;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

/** `params` as given: an object (JSON in a query string). */
function paramsOf(raw: unknown): Record<string, JSONValue> | { error: string } {
  if (raw === undefined || raw === null || raw === "") return {};
  let v = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw);
    } catch {
      return { error: "params isn't JSON" };
    }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: "params is an object, e.g. {\"files\": [\"src/a.ts\"]}" };
  return v as Record<string, JSONValue>;
}

/** The view a request names (`view`, saved) or gives (`spec`), and the vault it looks in. */
async function viewFor(
  actor: SignedInActor,
  input: { view?: unknown; spec?: unknown; vault?: unknown },
): Promise<{ spec: ViewSpec; vaultId: string | null } | { error: string; status: number; vaults?: string[] }> {
  const vault = typeof input.vault === "string" && input.vault ? input.vault : null;
  if (typeof input.view === "string" && input.view) {
    const found = await findSavedView(actor.userId, input.view, vault);
    if ("error" in found) return found;
    // A saved view looks in the vault it is saved in.
    return { spec: found.view.spec, vaultId: found.view.vault_id };
  }
  if (input.spec !== undefined && input.spec !== null && input.spec !== "") {
    let raw = input.spec;
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        return { error: "spec isn't JSON", status: 400 };
      }
    }
    const parsed = parseViewSpec(raw);
    if ("error" in parsed) return { error: parsed.error, status: 400 };
    return { spec: parsed.spec, vaultId: vault };
  }
  return { error: "Name a saved view (view=…) or give one (spec=…).", status: 400 };
}

async function evaluate(actor: SignedInActor, spec: ViewSpec, vaultId: string | null, ctx: Omit<ViewContext, "me">) {
  const candidates = await queryDocuments({ userId: actor.userId, contains: requiredProperties(spec), limit: MAX_CANDIDATES, vaultId });
  return { result: runView(spec, candidates, { ...ctx, me: meOf(actor) }), truncated: candidates.length >= MAX_CANDIDATES, candidates };
}

const SPEC_HELP =
  "A view: { filter, sort, group_by, columns, limit, title, description }. A filter is { field, op, value } (op: eq ne in exists missing lt lte gt gte path_matches), or { all | any: [...] } or { not }. Fields are front matter as written, plus $title $path $updated_at. Values may be $me, $today, $today+7d, $now, $params.<name>.";

// POST { name, spec, vault_id? } — save a view in a vault, under a name.
export const saveViewEndpoint = endpoint({
  id: "docs_saveView",
  method: "POST",
  path: "/docs/views",
  capability: null,
  scope: "write",
  params: [
    { name: "name", type: "string", required: true, description: "What it is asked for by: lowercase, digits, - and _ (e.g. today, needs-review)." },
    { name: "spec", type: "json", required: true, description: SPEC_HELP },
    { name: "vault_id", type: "string", description: "One of your vaults; omitted, your default vault." },
  ],
  summary: "Save a view: a named way to find documents by their properties",
  skill: {
    whenToUse:
      "To keep a retrieval for later, for you, other agents and people: today's todos, the documents a commit affects, what needs review. Saving under an existing name changes it, and the next query shows the change.",
    input: '{ name, spec: { filter, sort?, group_by?, columns? }, vault_id? }',
    output: "{ name, id, vault_id, created }",
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' -d '{"name":"needs-review","spec":{"filter":{"field":"needs_review","op":"eq","value":true}}}' "$BASE/docs/views"`,
  },
}, async (req, _params, a) => {
  let body: { name?: unknown; spec?: unknown; vault_id?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const parsed = parseViewSpec({ ...(body.spec && typeof body.spec === "object" ? body.spec : {}), name: body.name });
  if ("error" in parsed) return json({ error: parsed.error }, 400);
  if (typeof body.name !== "string" || !body.name) return json({ error: "name is required" }, 400);
  const vault = typeof body.vault_id === "string" && body.vault_id ? await vaultNamed(body.vault_id, a.actor.userId) : await ensureDefaultVault(a.actor.userId);
  if ("error" in vault) return vault.error;
  const vaultId = vault.id;
  if (!(await isInVault(vaultId, a.actor.userId))) return json({ error: "You're not in that vault." }, 403);
  const saved = await saveView({
    actor: a.actor,
    vaultId,
    spec: parsed.spec,
    beforeCreate: () => roomForDocument(req.headers, vaultId, a.actor.userId),
  });
  return json({ name: parsed.spec.name, id: saved.id, vault_id: vaultId, created: saved.created }, saved.created ? 201 : 200);
});

// GET — the saved views you can use.
export const listViewsEndpoint = endpoint({
  id: "docs_listViews",
  method: "GET",
  path: "/docs/views",
  capability: null,
  scope: "read",
  params: [{ name: "vault", type: "string", description: "Only the views saved in this vault." }],
  summary: "List saved views",
  skill: {
    whenToUse: "To see which retrievals already exist before writing a new one.",
    input: "?vault=<id>",
    output: "{ views: [{ name, title, description, vault_id, id, updated_at, error? }] }",
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/views" | jq '.views[].name'`,
  },
}, async (req, _params, a) => {
  const vault = new URL(req.url).searchParams.get("vault");
  return json({ views: await listSavedViews(a.actor.userId, vault) });
});

// GET ?view=<name> | ?spec=<json> — the documents a view finds, now.
export const queryViewEndpoint = endpoint({
  id: "docs_queryView",
  method: "GET",
  path: "/docs/views/query",
  capability: null,
  scope: "read",
  params: [
    { name: "view", type: "string", description: "A saved view by name (docs_listViews)." },
    { name: "spec", type: "json", description: `Or a view given here. ${SPEC_HELP}` },
    { name: "params", type: "json", description: "Values for $params.<name>, e.g. {\"files\": [\"src/billing/pay.ts\"]}." },
    { name: "vault", type: "string", description: "Look in this vault only (a saved view looks in its own)." },
    { name: "tz", type: "string", description: "The time zone $today is in, e.g. America/Los_Angeles (default UTC)." },
  ],
  summary: "Query a view: documents found, sorted and grouped by their properties",
  skill: {
    whenToUse:
      "To find documents by their front matter rather than their words: a saved view by name, or a retrieval of your own. The answer is always current.",
    input: "?view=today&tz=America/Los_Angeles · ?view=affected-by-commit&params={\"files\":[…]} · ?spec={…}",
    output: "{ name, title, today, time_zone, rows: [{ id, title, url, path, vault_id, updated_at, fields }], groups?, truncated }",
    example: `curl -s -G -H "$AUTH" -H "$CLIENT" "$BASE/docs/views/query" --data-urlencode 'view=needs-review' | jq '.rows[].title'`,
  },
}, async (req, _params, a) => {
  const q = new URL(req.url).searchParams;
  const view = await viewFor(a.actor, { view: q.get("view"), spec: q.get("spec"), vault: q.get("vault") });
  if ("error" in view) return json({ error: view.error, ...(view.vaults ? { vaults: view.vaults } : {}) }, view.status);
  const params = paramsOf(q.get("params"));
  if ("error" in params) return json({ error: params.error }, 400);
  const { result, truncated, candidates } = await evaluate(a.actor, view.spec, view.vaultId, {
    now: new Date(),
    timeZone: timeZoneOrNull(q.get("tz")) ?? "UTC",
    params,
  });
  const team = await teamDocs(a.actor.userId, candidates);
  const urls = new Map(candidates.map((d) => [d.id, docLink(req, a.actor.userId, d, team.has(d.id))]));
  const linked = (rows: ViewRow[]) => rows.map((r) => ({ ...r, url: urls.get(r.id) }));
  return json({
    ...result,
    rows: linked(result.rows),
    ...(result.groups ? { groups: result.groups.map((g) => ({ ...g, rows: linked(g.rows) })) } : {}),
    truncated,
  });
});

/** A front matter key a person or agent may set. */
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
/** Never set by hand: confirmations are recorded by docs_verifyDoc. */
const RESERVED = new Set(["verified"]);

function checkKeys(keys: string[]): string | null {
  for (const key of keys) {
    if (!KEY_RE.test(key)) return `${key} isn't a field name (letters, digits, _ . -)`;
    if (RESERVED.has(key)) return `\`${key}\` isn't set by hand. Confirm the document with docs_verifyDoc instead.`;
  }
  return keys.length ? null : "nothing to set";
}

/** Set fields on one document, a line each, in the actor's name. True when it changed. */
async function setFields(docId: string, seed: string, actor: Parameters<typeof editDocCrdt>[2]["actor"], set: Record<string, JSONValue>, label: string): Promise<boolean> {
  const apply = (md: string) => Object.entries(set).reduce((m, [k, v]) => withFrontmatterField(m, k, v), md);
  const before = await readDocCrdt(docId, seed, getMarkdown);
  if (apply(before) === before) return false;
  await editDocCrdt(docId, seed, { actor, label }, (doc) => {
    setMarkdown(doc, apply(getMarkdown(doc)));
  });
  return true;
}

// POST { key, value } — set one property of a document, in the caller's name.
export const setPropertyEndpoint = endpoint({
  id: "docs_setProperty",
  method: "POST",
  path: "/docs/:id/properties",
  capability: "editor",
  scope: "write",
  params: [
    { name: "key", type: "string", required: true, description: "The front matter field, e.g. done, due, needs_review." },
    { name: "value", type: "json", required: true, description: "Its new value: text, a number, true/false, null, or a list." },
  ],
  summary: "Set one property (front matter field) of a document",
  skill: {
    whenToUse:
      "To change one field of a document's front matter without touching the rest: mark a todo done, move a due date, clear needs_review after a review.",
    input: "{ key: string, value: JSON }",
    output: "{ key, value, changed, url }",
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' -d '{"key":"done","value":true}' "$BASE/docs/$ID/properties"`,
  },
}, async (req, { id }, auth) => {
  let body: { key?: unknown; value?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (typeof body.key !== "string") return json({ error: "key is required" }, 400);
  const bad = checkKeys([body.key]);
  if (bad) return json({ error: bad }, 400);
  if (!("value" in body)) return json({ error: "value is required (null to empty it)" }, 400);
  const value = body.value as JSONValue;
  const changed = await setFields(id, auth.doc.content, auth.actor, { [body.key]: value }, `Set ${body.key}`);
  return json({ key: body.key, value, changed, url: docLink(req, accountOf(auth.actor), auth.doc, auth.team) });
});

// POST { view | spec, params?, set } — set properties on every document a view finds.
export const updateWhereEndpoint = endpoint({
  id: "docs_updateWhere",
  method: "POST",
  path: "/docs/views/update",
  capability: null,
  scope: "write",
  params: [
    { name: "view", type: "string", description: "A saved view by name." },
    { name: "spec", type: "json", description: `Or a view given here. ${SPEC_HELP}` },
    { name: "params", type: "json", description: "Values for $params.<name> in the view and in `set`." },
    { name: "set", type: "json", required: true, description: "Properties to set on each document found, e.g. {\"needs_review\": true, \"review_commit\": \"$params.sha\"}." },
    { name: "vault", type: "string", description: "Look in this vault only (a saved view looks in its own)." },
    { name: "tz", type: "string", description: "The time zone $today is in (default UTC)." },
  ],
  summary: "Set properties on every document a view finds",
  skill: {
    whenToUse:
      "To act on a retrieval: after a commit, flag the documents it affects for review (view affected-by-commit, set needs_review). Each change is a front matter edit in your name; documents you can't edit are skipped and listed.",
    input: '{ view | spec, params?, set: { field: value } }',
    output: "{ matched, updated: [{ id, title, url }], unchanged: [id], skipped: [{ id, reason }], truncated }",
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' -d '{"view":"affected-by-commit","params":{"files":["src/billing/pay.ts"],"sha":"abc123"},"set":{"needs_review":true,"review_commit":"$params.sha"}}' "$BASE/docs/views/update"`,
  },
}, async (req, _params, a) => {
  let body: { view?: unknown; spec?: unknown; params?: unknown; set?: unknown; vault?: unknown; tz?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (!body.set || typeof body.set !== "object" || Array.isArray(body.set)) return json({ error: "set is an object of fields to set" }, 400);
  const bad = checkKeys(Object.keys(body.set));
  if (bad) return json({ error: bad }, 400);
  const view = await viewFor(a.actor, body);
  if ("error" in view) return json({ error: view.error, ...(view.vaults ? { vaults: view.vaults } : {}) }, view.status);
  const params = paramsOf(body.params);
  if ("error" in params) return json({ error: params.error }, 400);

  const ctx = { now: new Date(), timeZone: timeZoneOrNull(body.tz) ?? "UTC", params };
  const { result, truncated } = await evaluate(a.actor, view.spec, view.vaultId, ctx);
  const set = resolveValues(body.set as Record<string, JSONValue>, { ...ctx, me: meOf(a.actor) });
  const label = `Set ${Object.keys(set).join(", ")} (view ${view.spec.name})`;

  const updated: { id: string; title: string; url: string }[] = [];
  const unchanged: string[] = [];
  const skipped: { id: string; reason: string }[] = [];
  for (const row of result.rows.slice(0, MAX_UPDATES)) {
    // Each document is checked on its own: finding it takes viewer, changing it editor.
    const auth = await requireDocCapability(req, row.id, "editor");
    if (!auth.ok) {
      skipped.push({ id: row.id, reason: auth.error });
      continue;
    }
    if (await setFields(row.id, auth.doc.content, auth.actor, set, label)) updated.push({ id: row.id, title: row.title, url: docLink(req, a.actor.userId, auth.doc, auth.team) });
    else unchanged.push(row.id);
  }
  for (const row of result.rows.slice(MAX_UPDATES)) skipped.push({ id: row.id, reason: `more than ${MAX_UPDATES} documents; run it again` });
  return json({ matched: result.rows.length, updated, unchanged, skipped, set, truncated });
});
