import { dismissFlag, listDocFlags, listVaultFlags, userCanSeeVault } from "../server";
import { endpoint } from "./define";
import { json } from "./respond";
import { actorRef } from "./status";

// Flags: what Markbase worked out is wrong with a document (it conflicts
// with another, something newer made it outdated, nobody has checked it),
// each with what it stands on. They are worked out by the hourly scan
// (docs/doc-flags-pipeline.md) and only read here; the one write is a person
// or an agent saying a flag is not one.

const OUTPUT = "{ flags: [{ id, kind: conflict | outdated | unchecked, status, how, found_at, evidence: [{ doc_id, title, role: side | outdated | cause | subject, quote }] }] }";

// GET — the open flags on one document.
export const docFlagsEndpoint = endpoint({
  id: "docs_docFlags",
  method: "GET",
  path: "/docs/:id/flags",
  capability: "viewer",
  scope: "read",
  summary: "Flags: whether a document conflicts with another, is outdated, or is unchecked, and why",
  skill: {
    whenToUse:
      "Before relying on a document or acting on what it says: a conflict means another document states the same fact differently, outdated means something newer replaced it, unchecked means no person has confirmed its current text.",
    input: "",
    output: OUTPUT,
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID/flags" | jq '.flags[] | {kind, how}'`,
  },
}, async (_req, { id }) => json({ flags: await listDocFlags(id) }));

// GET ?vault=<id> — every open flag in a vault.
export const listFlagsEndpoint = endpoint({
  id: "docs_listFlags",
  method: "GET",
  path: "/docs/flags",
  capability: null,
  scope: "read",
  params: [{ name: "vault", type: "string", required: true, description: "The vault to look in (docs_listVaults)." }],
  summary: "List a vault's flags: the documents that conflict, are outdated or are unchecked",
  skill: {
    whenToUse: "To see which documents in a vault need a look, before choosing what to fix or which document to trust.",
    input: "?vault=<id>",
    output: OUTPUT,
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/docs/flags?vault=$VAULT" | jq '.flags | group_by(.kind) | map({kind: .[0].kind, n: length})'`,
  },
}, async (req, _params, a) => {
  const vault = new URL(req.url).searchParams.get("vault");
  if (!vault) return json({ error: "Name the vault: ?vault=<id>." }, 400);
  if (!(await userCanSeeVault(vault, a.actor.userId))) return json({ error: "Vault not found" }, 404);
  return json({ flags: await listVaultFlags(vault) });
});

// POST — this flag is not one.
export const dismissFlagEndpoint = endpoint({
  id: "docs_dismissFlag",
  method: "POST",
  path: "/docs/:id/flags/dismiss",
  capability: "editor",
  scope: "write",
  params: [
    { name: "flag", type: "string", required: true, description: "The flag's id (docs_docFlags)." },
    { name: "note", type: "string", description: "Why it is not one, for whoever looks next." },
  ],
  summary: "Dismiss a flag on a document: say it is not a problem",
  skill: {
    whenToUse:
      "Only when you checked and the flag is wrong, for example two statements that are both true in their own scope. It stays dismissed until one of its sides changes. To fix a real one, edit the document instead.",
    input: `{ "flag": "<id>", "note": "..." }`,
    output: "{ dismissed: true }",
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" -H "content-type: application/json" -d '{"flag":"'$FLAG'"}' "$BASE/docs/$ID/flags/dismiss"`,
  },
}, async (req, { id }, auth) => {
  let body: { flag?: string; note?: string } = {};
  try {
    body = await req.json();
  } catch {
    // An empty or broken body is a missing flag, answered below.
  }
  if (typeof body.flag !== "string" || !body.flag) return json({ error: "Name the flag: { \"flag\": \"<id>\" }." }, 400);
  // A guest editing through a link has no name that would still mean them tomorrow.
  const by = actorRef(auth.actor) ?? "guest";
  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim() : null;
  if (!(await dismissFlag(id, body.flag, by, note))) return json({ error: "This document has no such open flag." }, 404);
  return json({ dismissed: true });
});
