import { randomBytes } from "node:crypto";
import { supabase } from "@markbase/server/supabase";
import { inKnowledge, intoKnowledge } from "@markbase/shared/docs";
import { logFailure } from "@markbase/shared/failure";
import { ownerDisplayName } from "./owner-name";
import { getUserDisplay } from "./users";
import { getVault, isInVault, type VaultRow } from "./vaults";
import { settleImages } from "./vault-team-images";
import { zeroth } from "./zeroth";

// Who is in a team's vault: the invites, joining, leaving, and turning one
// person's vault into a team's and back. What must happen whole or not at all
// is in the database (20261224160000_team_vaults.sql). Who may ask for each is
// the handlers' to check.

const db = () => supabase.schema("docs");

export interface VaultInvite {
  id: string;
  email: string;
  token: string;
  created_at: string;
  expires_at: string;
}

const INVITE = "id, email, token, created_at, expires_at";
const INVITE_DAYS = 14;
/** Document ids per query: they travel in the URL. */
const IDS = 200;

/** An address as invites hold it. */
export const inviteAddress = (email: string): string => email.trim().toLowerCase();

/** The accounts in a team's vault, its owner first. None for a personal vault. */
export async function listVaultPeople(vaultId: string): Promise<string[]> {
  const vault = await getVault(vaultId);
  if (vault?.kind !== "team") return [];
  const { data, error } = await db().from("vault_members").select("user_id").eq("vault_id", vaultId).order("created_at");
  if (error) throw error;
  return [vault.owner_id, ...data.map((r) => r.user_id as string)];
}

export interface VaultPerson {
  id: string;
  name: string;
  email: string | null;
  role: "owner" | "member";
}

/** The same, as their teammates see them. */
export async function describeVaultPeople(vault: VaultRow): Promise<VaultPerson[]> {
  const ids = vault.kind === "team" ? await listVaultPeople(vault.id) : [vault.owner_id];
  return Promise.all(
    ids.map(async (id): Promise<VaultPerson> => {
      const [name, { email }] = await Promise.all([ownerDisplayName(id), getUserDisplay(id)]);
      return { id, name, email, role: id === vault.owner_id ? "owner" : "member" };
    })
  );
}

/** The invites nobody has taken up, newest first, ones that have run out included. */
export async function listVaultInvites(vaultId: string): Promise<VaultInvite[]> {
  const { data, error } = await db().from("vault_invites").select(INVITE).eq("vault_id", vaultId).is("accepted_at", null).order("created_at", { ascending: false });
  if (error) throw error;
  return data as VaultInvite[];
}

/** Invite an address. One already waiting gets a new link and starts again: the old link stops working. */
export async function inviteToVault(vaultId: string, email: string, invitedBy: string): Promise<VaultInvite> {
  await db().from("vault_invites").delete().eq("vault_id", vaultId).eq("email", email).is("accepted_at", null).throwOnError();
  const { data } = await db()
    .from("vault_invites")
    .insert({
      vault_id: vaultId,
      email,
      token: randomBytes(18).toString("base64url"),
      invited_by: invitedBy,
      expires_at: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    })
    .select(INVITE)
    .single()
    .throwOnError();
  return data as VaultInvite;
}

/** Take an invite back. False when there was none waiting. */
export async function withdrawVaultInvite(vaultId: string, inviteId: string): Promise<boolean> {
  const { data, error } = await db().from("vault_invites").delete().eq("vault_id", vaultId).eq("id", inviteId).is("accepted_at", null).select("id");
  if (error) throw error;
  return data.length > 0;
}

/** The invite a link is for, while it can be taken up. */
export async function readVaultInvite(token: string): Promise<{ email: string; vault: VaultRow; invitedBy: string } | null> {
  const { data, error } = await db().from("vault_invites").select("email, vault_id, invited_by").eq("token", token).is("accepted_at", null).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw error;
  const vault = data && (await getVault(data.vault_id as string));
  return vault?.kind === "team" ? { email: data!.email as string, vault, invitedBy: data!.invited_by as string } : null;
}

/**
 * Let the person an invite is for in. The vault they joined, or null when the
 * link is not one for them. Someone already in the vault gets it again: signing
 * in asks for the invite's page twice, and the first one uses the invite up.
 */
export async function acceptVaultInvite(token: string, userId: string): Promise<string | null> {
  // The account's address as sign-in holds it, never one the caller gives.
  const { email } = await getUserDisplay(userId);
  if (!email) return null;
  const { data, error } = await db().rpc("accept_vault_invite", { invite: token, member: userId, member_email: email });
  if (error) throw error;
  if (data) return data as string;
  const { data: spent } = await db().from("vault_invites").select("vault_id").eq("token", token).maybeSingle().throwOnError();
  return spent && (await isInVault(spent.vault_id as string, userId)) ? (spent.vault_id as string) : null;
}

/** A document the owner chose to share, and where it was when they chose. */
export interface SharedChoice {
  id: string;
  path: string | null;
}

/**
 * Make a person's vault a team's, sharing the documents they chose and nothing
 * else. One they moved since is not shared. The dream starts again from
 * nothing: what it knew came from files the team cannot see. False while a
 * dream is running, whose pages could quote them.
 */
export async function makeTeamVault(vault: VaultRow, choices: SharedChoice[]): Promise<boolean> {
  const titles = await titlesOf(vault.id, choices.filter((c) => c.path === null).map((c) => c.id));
  const share = choices
    .filter((c) => c.path === null || inKnowledge(c.path, "personal"))
    .map((c) => ({ id: c.id, from: c.path, to: intoKnowledge(c.path ?? `${titles.get(c.id) ?? "untitled"}.md`, "team") }));
  const { data: project, error } = await db().rpc("make_team_vault", { vault: vault.id, owner: vault.owner_id, share });
  if (error?.code === "55006") return false;
  if (error) throw error;
  // It holds what the dream read, private files included. Nothing points to it
  // any more, so failing to delete it does not undo what was done.
  if (project) await zeroth.deleteProject(project as string).catch((e) => logFailure(`makeTeamVault: Zeroth project ${project} is left over`, e, "upstream"));
  return true;
}

async function titlesOf(vaultId: string, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await db().from("documents").select("id, title").eq("vault_id", vaultId).in("id", ids);
  if (error) throw error;
  return new Map(data.map((r) => [r.id as string, (r.title as string).replace(/[/\\:*?"<>|]+/g, "-").trim() || "untitled"]));
}

/** Make a team's vault its owner's own again. False while someone else is in it. */
export async function makePersonalVault(vault: VaultRow): Promise<boolean> {
  const { error } = await db().rpc("make_personal_vault", { vault: vault.id, owner: vault.owner_id });
  if (error?.code === "23503") return false;
  if (error) throw error;
  return true;
}

/**
 * Take a person out of a team's vault. What they shared stays, as the owner's;
 * their private files go with them. Returns the files that stay and that other
 * people can still open, because the person shared or published them: ending
 * that is the owner's choice now.
 */
export async function removeFromVault(vault: VaultRow, userId: string): Promise<{ id: string; title: string }[]> {
  const [settle, theirs] = await Promise.all([settleImages(vault, userId), db().from("documents").select("id").eq("vault_id", vault.id).eq("owner_id", userId).is("deleted_at", null).throwOnError()]);
  const { error } = await db().rpc("remove_vault_member", { vault: vault.id, member: userId });
  if (error) throw error;
  // They are out whatever happens to the images.
  await settle().catch((e) => logFailure(`removeFromVault: images left in ${vault.id}`, e));
  return openToOthers(vault.id, theirs.data.map((d) => d.id as string));
}

/** Of these documents, the ones in the vault that someone outside it can open. */
async function openToOthers(vaultId: string, ids: string[]): Promise<{ id: string; title: string }[]> {
  const open: { id: string; title: string }[] = [];
  for (let i = 0; i < ids.length; i += IDS) {
    const { data } = await db()
      .from("documents")
      .select("id, title, published_at, members(user_id), links(revoked_at)")
      .eq("vault_id", vaultId)
      .in("id", ids.slice(i, i + IDS))
      .throwOnError();
    for (const d of data) if (d.published_at || d.members.length > 0 || d.links.some((l) => l.revoked_at === null)) open.push({ id: d.id as string, title: d.title as string });
  }
  return open;
}
