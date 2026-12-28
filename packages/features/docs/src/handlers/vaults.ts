import { knowledgeOnceVault } from "@markbase/shared/docs";
import { answerFailure, logFailure } from "@markbase/shared/failure";
import { hasAgentConnection } from "@markbase/server/api-keys";
import {
  convertFolderToVault,
  createVaultForAccount,
  deleteVault,
  endDreamOf,
  getVault,
  getDocument,
  githubRepositoryOf,
  knownInVault,
  listDocumentsForUser,
  listTeamVaultsOfOthers,
  listVaultsForUser,
  renameVault,
  roleInVault,
  turfWarDoc,
  userCanSeeVault,
  type VaultRole,
  type VaultRow,
} from "../server";
import { endpoint } from "./define";
import { PERSON_MOVES, viaMcp } from "./documents";
import { json } from "./respond";

/**
 * The vault, if it is this caller's — else the refusal to send.
 *
 * Two refusals, kept apart on purpose: 404 means there is no such vault, 403
 * means there is one and it is somebody else's. They used to be one 404 ("the
 * caller learns nothing about vaults that aren't theirs"), and the two things
 * a daemon has to do about them are opposites: a vault that is GONE has its
 * folder retired, a vault that is NOT YOURS is left exactly as it is. A client
 * that cannot tell them apart either trashes another account's files or can
 * never retire a deleted vault. What a 403 gives away is that a UUID exists —
 * a 122-bit id nobody can enumerate — which is a fair price for a daemon that
 * knows which of the two it is looking at (incident of 2026-10-30).
 */
export async function ownVault(id: string, userId: string): Promise<{ vault: VaultRow } | { error: Response }> {
  const vault = await getVault(id);
  if (!vault) return { error: json({ error: "Vault not found" }, 404) };
  if (vault.owner_id !== userId) return { error: json({ error: "You don't own this vault." }, 403) };
  return { vault };
}

/** The vault, if the caller is in it, with what they are there. The same two refusals. */
export async function vaultIn(id: string, userId: string): Promise<{ vault: VaultRow; role: VaultRole } | { error: Response }> {
  const vault = await getVault(id);
  if (!vault) return { error: json({ error: "Vault not found" }, 404) };
  const role = await roleInVault(vault, userId);
  return role ? { vault, role } : { error: json({ error: "You're not in this vault." }, 403) };
}

// A vault is a named collection of documents that syncs to one local folder, so
// Work and Personal can be kept apart. The vault→folder mapping is NOT here: a
// local path is per-machine, so the CLI/desktop hold it.

// GET — the caller's vaults, oldest first (the first is default), then the
// team vaults of others they are in.
// Vaults: named collections of documents, each synced to one local folder.
export const listVaultsEndpoint = endpoint({
  id: "docs_listVaults",
  method: "GET",
  path: "/vaults",
  capability: null,
  scope: "read",
  summary: "List your vaults",
  skill: {
    whenToUse: "To see which vaults exist before listing, searching or creating documents in one.",
    input: "(nothing)",
    output: "{ vaults: [{ id, name, kind: personal | team, role: owner | member, created_at }] }",
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults" | jq '.vaults'`,
  },
}, async (_req, _params, a) => {
  // No auto-seed: a user with no vault gets an empty list, which the UI
  // turns into the "create your first vault" onboarding. (A document created
  // without a vault_id still resolves a default in POST /docs, so the
  // invariant that every document lives in a vault holds.)
  const [own, others] = await Promise.all([listVaultsForUser(a.actor.userId), listTeamVaultsOfOthers(a.actor.userId)]);
  return json({ vaults: [...own.map((v) => ({ ...v, role: "owner" })), ...others.map((v) => ({ ...v, role: "member" }))] });
});

// POST — create a vault. { name }
export const createVaultEndpoint = endpoint({
  id: "docs_createVault",
  method: "POST",
  path: "/vaults",
  capability: null,
  connectionAccess: "editor",
  scope: "write",
  params: [
    { name: "name", type: "string", required: true },
    { name: "welcome", type: "boolean", description: "false leaves out the Welcome document an account's first vault comes with." },
  ],
  summary: "Create a vault",
}, async (req, _params, a) => {
  let body: { name?: string; welcome?: boolean } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const name = body.name?.trim();
  if (!name) return json({ error: "name is required" }, 400);

  // An account's first vault arrives with a Welcome document in it — the
  // first thing a new person sees in the folder they just mounted. Only the
  // first: a second vault's owner has seen it (see server/first-vault).
  const { vault, first } = await createVaultForAccount(a.actor.userId, name, body.welcome !== false);
  if (!first) return json({ vault }, 201);

  // The app offers "Connect an agent" once, after a first vault. The answer
  // to "does this account have one already" rides along, so the app does not
  // offer it to a person who connected an agent before they ever made a
  // vault. Unknown is "no": the offer is skippable, a missing one is not.
  let agentConnected = false;
  try {
    agentConnected = await hasAgentConnection(a.actor.userId);
  } catch {
    // offer it
  }
  return json({ vault, agent_connected: agentConnected }, 201);
});

/**
 * GET — does this vault still exist, and are you in it?
 *
 * Exists so a client can ASK about one vault rather than infer from a list.
 * The desktop app unmounts a vault it believes was deleted in the cloud, and
 * moves that folder's files to .trash — so "absent from the list" is far too
 * weak a basis: a 200 carrying a short or malformed list looks exactly like
 * a deletion of everything it omits. It has already cost a vault, which sat
 * unmounted for five days with nobody able to say why.
 *
 * A 404 here is an answer about THAT vault: it is gone. A 403 is a different
 * answer: it exists and the caller is not in it (see ownVault) — a daemon holding
 * its folder must not sync it, and must not retire it either. Anything else
 * — 200, a timeout, a 500 — is not an answer, and the caller is expected to
 * do nothing.
 */
export const readVaultEndpoint = endpoint({
  id: "docs_readVault",
  method: "GET",
  path: "/vaults/:id",
  capability: null,
  scope: "read",
  summary: "One of your vaults (404: gone; 403: somebody else's)",
}, async (_req, { id }, a) => {
  const found = await vaultIn(id, a.actor.userId);
  if ("error" in found) return found.error;
  return json({ vault: { ...found.vault, role: found.role } });
});

// GET — what the vault's connections have brought in, for offering under a
// document's properties: the repository its GitHub connection names, the
// paths its code changes touched, the services its incidents named.
export const vaultKnownEndpoint = endpoint({
  id: "docs_vaultKnown",
  method: "GET",
  path: "/vaults/:id/known",
  capability: null,
  scope: "read",
  summary: "What a vault's connections have seen: its repository, the paths changes touched, the services incidents named",
  skill: {
    whenToUse:
      "Before setting `covers` or `service` on a document, to use the paths and service names the vault's GitHub and Grafana OnCall connections have already sent, rather than guessing them. Empty until a connection has delivered something.",
    input: "",
    output: "{ repository: string | null, paths: [string], services: [string] }",
    example: `curl -s -H "$AUTH" -H "$CLIENT" "$BASE/vaults/$VAULT/known" | jq '.services'`,
  },
}, async (_req, { id }, a) => {
  if (!(await userCanSeeVault(id, a.actor.userId))) return json({ error: "Vault not found" }, 404);
  const [repository, known] = await Promise.all([githubRepositoryOf(id), knownInVault(id)]);
  return json({ repository, ...known });
});

// PATCH — rename a vault. { name }
export const renameVaultEndpoint = endpoint({
  id: "docs_renameVault",
  method: "PATCH",
  path: "/vaults/:id",
  capability: null,
  connectionAccess: "editor",
  scope: "write",
  params: [{ name: "name", type: "string", required: true }],
  summary: "Rename a vault",
}, async (req, { id }, a) => {
  let body: { name?: string } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const name = body.name?.trim();
  if (!name) return json({ error: "name is required" }, 400);

  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;

  await renameVault(id, name);
  return json({ vault: { ...own.vault, name } });
});

// DELETE — delete a vault and all its documents (cloud side). The
// desktop/CLI daemon moves the local files to the folder's .trash/ when it
// sees the vault vanish from the list.
export const deleteVaultEndpoint = endpoint({
  id: "docs_deleteVault",
  method: "DELETE",
  path: "/vaults/:id",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  summary: "Delete a vault and every document in it",
  destructive: true,
}, async (_req, { id }, a) => {
  // Settled here, with the same two answers as GET and PATCH; deleteVault's
  // own check (one "not found" for both) stays as the belt to these braces.
  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;
  // It would take the game's page with it, which no agent may change.
  const game = a.actor.kind === "agent" ? turfWarDoc() : null;
  if (game && (await getDocument(game))?.vault_id === id) return json({ error: "Infinite Turf War is played in this vault, so only its owner can delete it, in Markbase." }, 403);

  try {
    // A Markdream that does not answer is no reason to keep a vault.
    await endDreamOf(id).catch((e) => logFailure("docs_deleteVault: the vault's dream was not stopped", e, "upstream"));
    await deleteVault(id, a.actor.userId);
    return json({ ok: true });
  } catch (e) {
    return answerFailure("docs_deleteVault", e, { expected: { matching: /not found/i, status: 404 } });
  }
});

// POST — promote a folder inside a vault to a vault of its own.
// { fromVaultId, folder, name }
//
// The operation a mount can't do. Mounting points a folder at a vault that
// already EXISTS, so mounting a plain folder inside a vault is refused — this
// is what that refusal points at. The documents under the folder move into the
// new vault and their paths are re-based, because a path is vault-relative and
// the folder is now the root.
export const convertFolderToVaultEndpoint = endpoint({
  id: "docs_convertFolderToVault",
  method: "POST",
  path: "/vaults/convert",
  capability: null,
  connectionAccess: "editor",
  scope: "write",
  params: [
    { name: "fromVaultId", type: "string", required: true },
    { name: "folder", type: "string", required: true, description: "The folder inside that vault, vault-relative." },
    { name: "name", type: "string", required: true, description: "The new vault's name." },
  ],
  summary: "Make a folder inside a vault a vault of its own",
}, async (req, _params, a) => {
  let body: { fromVaultId?: string; folder?: string; name?: string } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const fromVaultId = body.fromVaultId?.trim();
  const folder = body.folder?.trim();
  const name = body.name?.trim();
  if (!fromVaultId) return json({ error: "fromVaultId is required" }, 400);
  if (!folder) return json({ error: "folder is required" }, 400);
  if (!name) return json({ error: "name is required" }, 400);
  // Out of Private and into a vault whose dream would read it.
  if (viaMcp(req)) {
    const [from, documents] = await Promise.all([getVault(fromVaultId), listDocumentsForUser(a.actor.userId, fromVaultId)]);
    if (documents.some((d) => knowledgeOnceVault(d.path, folder, from?.kind ?? "personal"))) return json({ error: PERSON_MOVES }, 403);
  }

  try {
    const { vault, moved } = await convertFolderToVault({
      ownerId: a.actor.userId,
      fromVaultId,
      folder,
      name,
    });
    return json({ vault, moved }, 201);
  } catch (e) {
    // "Vault not found" covers both a bad id and someone else's vault: the
    // caller learns nothing about vaults that aren't theirs.
    return answerFailure("docs_convertFolderToVault", e, { expected: { matching: /not found|root/i, status: 400 } });
  }
});
