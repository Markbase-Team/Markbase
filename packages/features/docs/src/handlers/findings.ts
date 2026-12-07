import { dismissFinding, listDocFindings, listVaultFindings, userCanSeeVault } from "../server";
import { endpoint } from "./define";
import { json } from "./respond";
import { actorRef } from "./status";

// Findings: what Markbase worked out is wrong with a document (it conflicts
// with another, something newer made it outdated, nobody has checked it),
// each with what it stands on. They are worked out by the hourly scan
// (docs/findings-pipeline.md) and only read here; the one write is a person
// or an agent saying a finding is not one.

const OUTPUT = "{ findings: [{ id, kind: conflict | outdated | unchecked, status, how, found_at, evidence: [{ doc_id, title, role: side | outdated | cause | subject, quote }] }] }";

// GET — the open findings on one document.
export const docFindingsEndpoint = endpoint({
  id: "docs_docFindings",
  method: "GET",
  path: "/docs/:id/findings",
  capability: "viewer",
  scope: "read",
  summary: "Findings: whether a document conflicts with another, is outdated, or is unchecked, and why",
  skill: {
    whenToUse:
      "Before relying on a document or acting on what it says: a conflict means another document states the same fact differently, outdated means something newer replaced it, unchecked means no person has confirmed its current text.",
    input: "",
    output: OUTPUT,
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID/findings" | jq '.findings[] | {kind, how}'`,
  },
}, async (_req, { id }) => json({ findings: await listDocFindings(id) }));

// GET ?vault=<id> — every open finding in a vault.
export const listFindingsEndpoint = endpoint({
  id: "docs_listFindings",
  method: "GET",
  path: "/docs/findings",
  capability: null,
  scope: "read",
  params: [{ name: "vault", type: "string", required: true, description: "The vault to look in (docs_listVaults)." }],
  summary: "List a vault's findings: the documents that conflict, are outdated or are unchecked",
  skill: {
    whenToUse: "To see which documents in a vault need a look, before choosing what to fix or which document to trust.",
    input: "?vault=<id>",
    output: OUTPUT,
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/findings?vault=$VAULT" | jq '.findings | group_by(.kind) | map({kind: .[0].kind, n: length})'`,
  },
}, async (req, _params, a) => {
  const vault = new URL(req.url).searchParams.get("vault");
  if (!vault) return json({ error: "Name the vault: ?vault=<id>." }, 400);
  if (!(await userCanSeeVault(vault, a.actor.userId))) return json({ error: "Vault not found" }, 404);
  return json({ findings: await listVaultFindings(vault) });
});

// POST — this finding is not one.
export const dismissFindingEndpoint = endpoint({
  id: "docs_dismissFinding",
  method: "POST",
  path: "/docs/:id/findings/dismiss",
  capability: "editor",
  scope: "write",
  params: [
    { name: "finding", type: "string", required: true, description: "The finding's id (docs_docFindings)." },
    { name: "note", type: "string", description: "Why it is not one, for whoever looks next." },
  ],
  summary: "Dismiss a finding on a document: say it is not a problem",
  skill: {
    whenToUse:
      "Only when you checked and the finding is wrong, for example two statements that are both true in their own scope. It stays dismissed until one of its sides changes. To fix a real one, edit the document instead.",
    input: `{ "finding": "<id>", "note": "..." }`,
    output: "{ dismissed: true }",
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" -H "content-type: application/json" -d '{"finding":"'$FINDING'"}' "$BASE/docs/$ID/findings/dismiss"`,
  },
}, async (req, { id }, auth) => {
  let body: { finding?: string; note?: string } = {};
  try {
    body = await req.json();
  } catch {
    // An empty or broken body is a missing finding, answered below.
  }
  if (typeof body.finding !== "string" || !body.finding) return json({ error: "Name the finding: { \"finding\": \"<id>\" }." }, 400);
  // A guest editing through a link has no name that would still mean them tomorrow.
  const by = actorRef(auth.actor) ?? "guest";
  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim() : null;
  if (!(await dismissFinding(id, body.finding, by, note))) return json({ error: "This document has no such open finding." }, 404);
  return json({ dismissed: true });
});
