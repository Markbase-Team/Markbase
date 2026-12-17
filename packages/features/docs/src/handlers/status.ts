import { baselineOf, docStatus, inlineChanges, lineHistory, timelineOf, type ActorRef, type TimelineWithChanges } from "@markbase/shared/docs";
import { addConfirmation, closeUnchecked, githubRepositoryOf, listConfirmations, listDocEvents, ownerDisplayName, readDocCrdt, textAndHistory, type Actor } from "../server";
import { endpoint } from "./define";
import { json } from "./respond";

// Doc types, layer 1: what Markbase works out about a document (its core
// fields, any warnings about them, how trusted its current text is, whether a
// review is due), and the one write that feeds the trust: a confirmation.
// Design: "Doc types v2: fixed core, user types, rules" in the Markbase vault.
//
// Confirmations live in docs.doc_confirmations, written only here as the
// signed-in caller. Nothing in the document's text can add one.

/**
 * The actor as Markbase names it: `human:<user id>` for a person,
 * `agent:<tool>` for an agent. A guest has no account, so no name that would
 * still mean them tomorrow.
 */
export function actorRef(actor: Actor): ActorRef | null {
  if (actor.kind === "user") return `human:${actor.userId}`;
  if (actor.kind === "agent") return `agent:${actor.agent?.tool ?? actor.name}`;
  return null;
}

/** A person's name for a `human:<user id>` reference; other actors read as they are written. */
async function nameOf(by: ActorRef): Promise<string> {
  if (!by.startsWith("human:")) return by.slice(by.indexOf(":") + 1) || by;
  return ownerDisplayName(by.slice("human:".length));
}

// GET — the document's status, worked out from its front matter, history and confirmations.
export const docStatusEndpoint = endpoint({
  id: "docs_docStatus",
  method: "GET",
  path: "/docs/:id/status",
  capability: "viewer",
  scope: "read",
  summary: "Status (core fields, warnings, trust, whether a review is due)",
  skill: {
    whenToUse:
      "To know how far to trust a document before relying on it: whether anyone confirmed its current text (a person or an agent), whether it is deprecated, and whether a review is due.",
    input: "",
    output:
      "{ fields: { type, status, superseded_by, owner, audience, covers, review_by }, warnings: [{ field, message }], last_meaningful_change, trust: unverified | agent_confirmed | human_confirmed, current_confirmations: [{ by, at, name }], needs_review }",
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID/status" | jq '{trust, needs_review}'`,
  },
}, async (_req, { id }, auth) => {
  const [{ markdown, versions }, confirmations] = await Promise.all([
    readDocCrdt(id, auth.doc.content, textAndHistory),
    listConfirmations(id),
  ]);
  const report = docStatus(markdown, versions, confirmations);
  const current_confirmations = await Promise.all(
    report.current_confirmations.map(async (c) => ({ ...c, name: await nameOf(c.by) })),
  );
  return json({ ...report, current_confirmations });
});

// POST — confirm the document's current text is right, as the caller.
export const verifyDocEndpoint = endpoint({
  id: "docs_verifyDoc",
  method: "POST",
  path: "/docs/:id/verify",
  capability: "editor",
  scope: "write",
  summary: "Confirm the current text is right, as you",
  skill: {
    whenToUse:
      "Only after checking the document against its source (the code, the system, the person who knows) and finding it right. Recorded in your name, whoever made the changes; the next meaningful edit ends it.",
    input: "",
    output: "{ verified: { by, at }, trust }",
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID/verify"`,
  },
}, async (_req, { id }, auth) => {
  const actor = auth.actor;
  const by = actorRef(actor);
  if (!by || actor.kind === "guest") return json({ error: "Sign in to confirm a document." }, 403);

  const { markdown, versions } = await readDocCrdt(id, auth.doc.content, textAndHistory);
  await addConfirmation({ docId: id, userId: actor.userId, actor: by, version: Math.max(versions.length - 1, 0) });
  // Confirmed text is not unchecked: say so now, the scan only looks at documents whose text changed.
  await closeUnchecked(auth.doc.vault_id, id, by);
  const report = docStatus(markdown, versions, await listConfirmations(id));
  const verified = report.current_confirmations.at(-1) ?? { by, at: new Date().toISOString() };
  return json({ verified, trust: report.trust });
});

// GET — the document's timeline: everything that happened to it, oldest
// first, who last checked it, and what changed since.
export const docTimelineEndpoint = endpoint({
  id: "docs_docTimeline",
  method: "GET",
  path: "/docs/:id/timeline",
  capability: "viewer",
  scope: "read",
  summary: "Timeline: what happened to the document, who last checked it, what changed since",
  skill: {
    whenToUse:
      "To see what happened to a document before relying on it or changing it: every edit with its new text, every property change, who checked it and when, and the pull requests and incidents linked to it, with the tools' own times. changes_since counts what outdates the text since the last check; changed_blocks are the blocks of the text that changed since. changes says what changed in each block since version `since` (default: the last check, else the last version a person wrote without an agent), and who changed it.",
    input: "?since=<version index> | check (optional)",
    output: "{ events: [{ id, kind, source, at, actor: { name, agent }, title?, ref?, url?, fields, link }], last_check: { id, by, name, at, version } | null, changes_since, changed_blocks: [number], changes: { mode, since, from, latest, created, units: [{ index, kind, was, authors, edits, churn }], removed: [{ before, texts, authors, at }], total } }",
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID/timeline" | jq '{last_check, changes_since}'`,
  },
}, async (req, { id }, auth) => {
  const asked = new URL(req.url).searchParams.get("since");
  const [{ markdown, versions }, confirmations, external, repository] = await Promise.all([
    readDocCrdt(id, auth.doc.content, textAndHistory),
    listConfirmations(id),
    listDocEvents(id),
    githubRepositoryOf(auth.doc.vault_id),
  ]);
  const named = await Promise.all(confirmations.map(async (c) => ({ ...c, name: await nameOf(c.by) })));
  const indexed = versions.map((v, index) => ({ ...v, index }));
  const timeline = timelineOf({ versions: indexed, confirmations: named, external, markdown, repository });
  // The baseline: the version the reader asked from, else the last check, else the last edit a person made.
  const { since, from } = baselineOf({
    asked: asked === "check" ? "check" : asked !== null && /^\d+$/.test(asked) ? Number(asked) : null,
    check: timeline.last_check,
    versions: indexed,
  });
  const answer: TimelineWithChanges = { ...timeline, changes: inlineChanges({ versions: indexed, since, from, markdown }) };
  return json(answer);
});

// GET — one changed line's history since a version, for the popover on its
// chip. Asked when the popover opens, so the timeline answer stays small.
export const lineHistoryEndpoint = endpoint({
  id: "docs_lineHistory",
  method: "GET",
  path: "/docs/:id/line-history",
  capability: "viewer",
  scope: "read",
  params: [
    { name: "since", type: "number", required: true, description: "The version the changes are counted from: the timeline's changes.since." },
    { name: "unit", type: "number", required: true, description: "The changed block's index: a unit's index in the timeline's changes." },
  ],
  summary: "One changed block's history since a version",
  humanOnly: true,
  why: "Feeds the popover on a changed block in the editor. An agent reads every edit whole with docs_docTimeline.",
}, async (req, { id }, auth) => {
  const query = new URL(req.url).searchParams;
  const since = query.get("since") ?? "";
  const unit = query.get("unit") ?? "";
  if (!/^\d+$/.test(since) || !/^\d+$/.test(unit)) return json({ error: "Say since and unit, as whole numbers." }, 400);
  const { markdown, versions } = await readDocCrdt(id, auth.doc.content, textAndHistory);
  const found = lineHistory({ versions: versions.map((v, index) => ({ ...v, index })), since: Number(since), markdown }, Number(unit));
  return found ? json(found) : json({ error: "That block has no changes since then." }, 404);
});
