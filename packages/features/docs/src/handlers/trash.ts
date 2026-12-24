import { restoreFromTrash, trashOf } from "../server";
import { endpoint } from "./define";
import { docLink } from "./doc-link";
import { json } from "./respond";
import { vaultIn } from "./vaults";

// A vault's trash, and taking a document out of it. Both ask for what
// deleting asks for: the owner, and a connection given Owner access.

export const listTrashEndpoint = endpoint({
  id: "docs_listTrash",
  method: "GET",
  path: "/vaults/:id/trash",
  capability: null,
  connectionAccess: "owner",
  scope: "read",
  summary: "Your documents in a vault's trash, newest first",
  skill: {
    whenToUse: "When the person wants a deleted document back, or asks what was deleted. Restore one with docs_untrashDoc.",
    input: "",
    output: "{ docs: [{ id, title, path, deleted_at, tab_of }], more }",
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT/trash" | jq '.docs'`,
  },
}, async (_req, { id }, a) => {
  const found = await vaultIn(id, a.actor.userId);
  if ("error" in found) return found.error;
  return json(await trashOf(id, a.actor.userId));
});

export const untrashDocEndpoint = endpoint({
  id: "docs_untrashDoc",
  method: "POST",
  path: "/docs/:id/untrash",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  summary: "Take a deleted document out of the trash",
  skill: {
    whenToUse: "To undo deleting a document. It comes back where it was, with its text, comments, history and sharing. docs_listTrash gives the ids.",
    input: "",
    output: "{ ok, url }",
    example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" "$BASE/docs/$ID/untrash"`,
  },
}, async (req, { id }, a) => {
  const doc = await restoreFromTrash(id, a.actor.userId);
  if (!doc) return json({ error: "That document is not in your trash." }, 404);
  return json({ ok: true, url: docLink(req, a.actor.userId, doc) });
});
