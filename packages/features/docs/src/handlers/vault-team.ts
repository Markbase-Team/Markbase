import { isVaultAccess } from "@markbase/shared/docs";
import { isJsonObject, type Json, type JsonObject } from "@markbase/shared/json";
import { inviteUrl } from "@markbase/shared/document-url";
import { instanceUrlOf } from "@markbase/server/instance-url";
import { isRefusedEmail } from "@markbase/server/signup-domains";
import {
  acceptVaultInvite,
  checkDream,
  describeVaultPeople,
  inviteAddress,
  inviteToVault,
  listVaultInvites,
  mailInvite,
  makePersonalVault,
  makeTeamVault,
  removeFromVault,
  setMemberAccess,
  withdrawVaultInvite,
  hasDream,
  type SharedChoice,
  type VaultInvite,
} from "../server";
import { endpoint } from "./define";
import { json } from "./respond";
import { ownVault, vaultIn } from "./vaults";

// Who is in a vault. People's to decide, so none of it is offered to agents:
// each of these changes who can read a person's files.

const WHY = "It changes who can read a person's files.";
const NO_SUCH_ACCESS = "capability is editor, commenter or viewer.";

async function bodyOf(req: Request): Promise<JsonObject> {
  const body = (await req.json().catch(() => null)) as Json;
  return isJsonObject(body) ? body : {};
}

const linkTo = (req: Request, invite: VaultInvite) => ({
  id: invite.id,
  email: invite.email,
  capability: invite.capability,
  expires_at: invite.expires_at,
  url: inviteUrl(instanceUrlOf(req.headers, new URL(req.url).origin), invite.token),
});

/** What the owner chose to share, or null when it is not a list of documents. */
function choicesOf(share: Json | undefined): SharedChoice[] | null {
  if (!Array.isArray(share)) return null;
  const choices: SharedChoice[] = [];
  for (const c of share) {
    if (!isJsonObject(c) || typeof c.id !== "string" || (c.path !== null && typeof c.path !== "string")) return null;
    choices.push({ id: c.id, path: c.path });
  }
  return choices;
}

// GET — who is in the vault and, for its owner, who has been invited.
export const vaultPeopleEndpoint = endpoint({
  id: "docs_vaultPeople",
  method: "GET",
  path: "/vaults/:id/people",
  capability: null,
  scope: "read",
  summary: "Who is in a vault, and who is invited",
  humanOnly: true,
  why: WHY,
}, async (req, { id }, a) => {
  const found = await vaultIn(id, a.actor.userId);
  if ("error" in found) return found.error;
  const [people, invites] = await Promise.all([describeVaultPeople(found.vault), found.role === "owner" ? listVaultInvites(id) : []]);
  return json({ kind: found.vault.kind, role: found.role, me: a.actor.userId, people, invites: invites.map((i) => linkTo(req, i)) });
});

// POST { email, capability?, share? } — invite someone. The first invite makes a personal
// vault a team's, so it must say what to share: [{ id, path }], with the path
// each had when the owner chose. Nothing else becomes readable. `emailed` says
// whether the invite was mailed to them; when not, its link is the owner's to send.
export const inviteToVaultEndpoint = endpoint({
  id: "docs_inviteToVault",
  method: "POST",
  path: "/vaults/:id/invites",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  params: [
    { name: "email", type: "string", required: true, description: "Whose invite it is. The link lets nobody else in." },
    { name: "capability", type: "string", description: "What they may do with what the vault shares: editor (without this), commenter or viewer." },
    { name: "share", type: "json", description: "For the first invite: the documents to share, [{ id, path }]." },
  ],
  summary: "Invite someone to a vault",
  humanOnly: true,
  why: WHY,
}, async (req, { id }, a) => {
  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;
  const body = await bodyOf(req);
  const email = typeof body.email === "string" ? inviteAddress(body.email) : "";
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return json({ error: "That is not an email address." }, 400);
  if (await isRefusedEmail(email)) return json({ error: "Temporary email addresses cannot be invited. Use their regular one." }, 400);
  const capability = body.capability === undefined ? "editor" : body.capability;
  if (!isVaultAccess(capability)) return json({ error: NO_SUCH_ACCESS }, 400);
  const people = await describeVaultPeople(own.vault);
  if (people.some((p) => p.email && inviteAddress(p.email) === email)) return json({ error: "They are in this vault already." }, 409);

  if (own.vault.kind !== "team") {
    const choices = choicesOf(body.share);
    if (!choices) return json({ error: "The first invite makes this a team vault. Choose what to share first." }, 409);
    // A run that has ended is saved first; one still going has to end.
    if (await hasDream(id)) await checkDream(id);
    if (!(await makeTeamVault(own.vault, choices))) return json({ error: "The dream is running. Invite them when it has finished." }, 409);
  }
  const made = await inviteToVault(id, email, a.actor.userId, capability);
  const invite = linkTo(req, made);
  return json({ invite, emailed: await mailInvite(made, own.vault.name, a.actor.userId, invite.url) }, 201);
});

// DELETE — take an invite back: its link stops working.
export const withdrawInviteEndpoint = endpoint({
  id: "docs_withdrawInvite",
  method: "DELETE",
  path: "/vaults/:id/invites/:invite",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  summary: "Take an invite to a vault back",
  humanOnly: true,
  why: WHY,
}, async (_req, { id, invite }, a) => {
  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;
  return (await withdrawVaultInvite(id, invite)) ? json({ ok: true }) : json({ error: "No such invite." }, 404);
});

// POST { token } — take up an invite. Only for the address it was made for.
export const acceptInviteEndpoint = endpoint({
  id: "docs_acceptInvite",
  method: "POST",
  path: "/vaults/join",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  params: [{ name: "token", type: "string", required: true }],
  summary: "Join a vault you were invited to",
  humanOnly: true,
  why: WHY,
}, async (req, _params, a) => {
  const { token } = await bodyOf(req);
  const vaultId = typeof token === "string" ? await acceptVaultInvite(token, a.actor.userId) : null;
  return vaultId ? json({ vault_id: vaultId }) : json({ error: "This invite has run out, or is for another email address." }, 404);
});

// PATCH { capability } — change what a member may do with what the vault shares.
export const setMemberAccessEndpoint = endpoint({
  id: "docs_setMemberAccess",
  method: "PATCH",
  path: "/vaults/:id/people/:person",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  params: [{ name: "capability", type: "string", required: true, description: "editor, commenter or viewer." }],
  summary: "Change what someone in a vault may do",
  humanOnly: true,
  why: WHY,
}, async (req, { id, person }, a) => {
  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;
  const { capability } = await bodyOf(req);
  if (!isVaultAccess(capability)) return json({ error: NO_SUCH_ACCESS }, 400);
  return (await setMemberAccess(id, person, capability)) ? json({ ok: true }) : json({ error: "They are not a member of this vault." }, 404);
});

// DELETE — take someone out, or leave. The owner cannot leave their own vault.
export const removePersonEndpoint = endpoint({
  id: "docs_removeFromVault",
  method: "DELETE",
  path: "/vaults/:id/people/:person",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  summary: "Take someone out of a vault, or leave it",
  humanOnly: true,
  why: WHY,
}, async (_req, { id, person }, a) => {
  const found = await vaultIn(id, a.actor.userId);
  if ("error" in found) return found.error;
  if (person === found.vault.owner_id) return json({ error: "The vault is its owner's: they cannot leave it." }, 400);
  if (found.role !== "owner" && person !== a.actor.userId) return json({ error: "Only the vault's owner can take someone out." }, 403);
  const open = await removeFromVault(found.vault, person);
  // What is still open to others is the owner's to know, and not someone's who left.
  return json({ ok: true, still_shared: found.role === "owner" ? open : [] });
});

// POST — make a team's vault with nobody else in it one person's again.
export const makePersonalEndpoint = endpoint({
  id: "docs_makeVaultPersonal",
  method: "POST",
  path: "/vaults/:id/personal",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  summary: "Make a team vault personal again",
  humanOnly: true,
  why: WHY,
}, async (_req, { id }, a) => {
  const own = await ownVault(id, a.actor.userId);
  if ("error" in own) return own.error;
  if (own.vault.kind !== "team") return json({ error: "It is a personal vault already." }, 409);
  return (await makePersonalVault(own.vault)) ? json({ ok: true }) : json({ error: "Someone else is still in the vault. Take them out first." }, 409);
});
