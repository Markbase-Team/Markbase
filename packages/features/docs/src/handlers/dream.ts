import { answerFailure } from "@markbase/shared/failure";
import { accountOf, KNOWLEDGE, PRIVATE_FOLDER, type DocDream, type VaultDream } from "@markbase/shared/docs";
import { checkDream, docDreamOf, startDream, zerothConfigured } from "../server";
import { endpoint } from "./define";
import { json } from "./respond";
import { ownVault, vaultIn } from "./vaults";

// The dream, as the app's screens ask for it: a vault's owner starts one, and
// whoever is in the vault sees how it is going. Not offered to agents: a dream costs money, and which
// documents it reads is where a person put them (all but the Private folder).

// GET — how the vault's dream is going. Saves the pages of a run that has ended.
export const vaultDreamEndpoint = endpoint({
  id: "docs_vaultDream",
  method: "GET",
  path: "/vaults/:id/dream",
  capability: null,
  scope: "read",
  summary: "How a vault's dream is going",
  humanOnly: true,
  why: "Progress for the app's Dream window; an agent reads the files the dream leaves.",
}, async (_req, { id }, a) => {
  const found = await vaultIn(id, a.actor.userId);
  if ("error" in found) return found.error;
  if (!zerothConfigured()) return json({ available: false } satisfies VaultDream);
  try {
    return json({ available: true, ...(await checkDream(id)) } satisfies VaultDream);
  } catch (e) {
    return answerFailure("docs_vaultDream", e, { kind: "upstream" });
  }
});

// POST — start one. A run in progress is left to go on.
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
}, async (_req, { id }, a) => {
  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;
  if (!zerothConfigured()) return json({ error: "This instance has no dream set up." }, 404);
  try {
    if (!(await startDream(own.vault))) return json({ error: `There is nothing in ${KNOWLEDGE} to read. Write something, or move a document out of ${PRIVATE_FOLDER}, first.` }, 409);
    return json({ available: true, ...(await checkDream(id)) } satisfies VaultDream, 202);
  } catch (e) {
    return answerFailure("docs_startDream", e, { kind: "upstream" });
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
