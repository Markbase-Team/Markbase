import { supabase } from "@markbase/server/supabase";
import type { Capability } from "./auth";

// Data layer for docs.members — the authenticated collaborators on a doc and
// their capability. `member` links create rows here on first open.

const db = () => supabase.schema("docs");

const RANK: Record<Capability, number> = { viewer: 1, commenter: 2, editor: 3, owner: 4 };

/** How many document ids one query asks about. */
const ID_CHUNK = 200;

const MEMBER_CAPS = new Set(["editor", "commenter", "viewer"]);

function isMemberCapability(c: string): c is Capability {
  return MEMBER_CAPS.has(c);
}

/**
 * What the user may do with someone else's document, or null when nothing: the
 * most of what was shared with them by itself and what being in its vault's
 * team gives them (docs.doc_access). `team` says whether the second is so.
 */
export async function getDocAccess(docId: string, userId: string): Promise<{ capability: Capability; team: boolean } | null> {
  const { data, error } = await db().from("doc_access").select("capability, through").eq("doc_id", docId).eq("user_id", userId);
  if (error) throw error;
  const rows = data as { capability: Capability; through: "share" | "team" }[];
  if (rows.length === 0) return null;
  const { capability } = rows.reduce((a, b) => (RANK[b.capability] > RANK[a.capability] ? b : a));
  return { capability, team: rows.some((r) => r.through === "team") };
}

/** What a list of documents needs to link each where the user has it: is this one from their team? */
export async function teamDocs(userId: string, docs: readonly { id: string; owner_id: string }[]): Promise<Set<string>> {
  return throughTeam(userId, docs.filter((d) => d.owner_id !== userId).map((d) => d.id));
}

/** Which of these documents the user has because they are in the team, not only because each was shared. */
export async function throughTeam(userId: string, docIds: string[]): Promise<Set<string>> {
  if (docIds.length === 0) return new Set();
  const found = new Set<string>();
  // Ids travel in the request's address, which has a limit.
  for (let i = 0; i < docIds.length; i += ID_CHUNK) {
    const { data, error } = await db().from("doc_access").select("doc_id").eq("user_id", userId).eq("through", "team").in("doc_id", docIds.slice(i, i + ID_CHUNK));
    if (error) throw error;
    for (const row of data) found.add(row.doc_id as string);
  }
  return found;
}

/**
 * Grant a user a capability on a doc (idempotent). Never downgrades an existing
 * higher grant — opening a commenter link doesn't strip your editor access.
 */
export async function grantMember(input: {
  docId: string;
  userId: string;
  capability: Capability;
  invitedBy?: string;
}): Promise<void> {
  // What was shared by itself, whatever their team also gives them: that ends when the document is made private.
  const existing = (await getMembership(input.docId, input.userId))?.capability;
  if (existing && RANK[existing] >= RANK[input.capability]) return;

  const { error } = await db()
    .from("members")
    .upsert(
      {
        doc_id: input.docId,
        user_id: input.userId,
        capability: input.capability,
        invited_by: input.invitedBy ?? null,
      },
      { onConflict: "doc_id,user_id" }
    );
  if (error) throw error;
}

export interface MemberRow {
  id: string;
  doc_id: string;
  user_id: string;
  capability: Capability;
  created_at: string;
}

export async function listMembers(docId: string): Promise<MemberRow[]> {
  const { data, error } = await db()
    .from("members")
    .select("id, doc_id, user_id, capability, created_at")
    .eq("doc_id", docId);
  if (error) throw error;
  return (data ?? []) as MemberRow[];
}

/**
 * What one user holds on one document: their capability, and where they file
 * it in their Shared Vault. Null when they are not a member — the owner has no
 * row, and neither does a stranger.
 */
export interface Membership {
  capability: Capability;
  /** The member's own path inside their Shared Vault; null = the default layout. */
  path: string | null;
}

export async function getMembership(docId: string, userId: string): Promise<Membership | null> {
  const { data, error } = await db()
    .from("members")
    .select("capability, path")
    .eq("doc_id", docId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  const cap = data?.capability;
  if (typeof cap !== "string" || !isMemberCapability(cap)) return null;
  return { capability: cap, path: typeof data?.path === "string" ? data.path : null };
}

/** Every document `userId` is a member of, with their capability and path on each. */
export async function listMembershipsForUser(
  userId: string
): Promise<Array<Membership & { docId: string }>> {
  const { data, error } = await db()
    .from("members")
    .select("doc_id, capability, path")
    .eq("user_id", userId);
  if (error) throw error;
  const rows = (data ?? []) as Array<{ doc_id: string; capability: string; path: string | null }>;
  return rows
    .filter((r) => isMemberCapability(r.capability))
    .map((r) => ({
      docId: r.doc_id,
      capability: r.capability as Capability,
      path: typeof r.path === "string" ? r.path : null,
    }));
}

/**
 * Where a member files a shared document in THEIR Shared Vault. Theirs alone:
 * the owner's `documents.path` is untouched, and so is every other member's.
 * Null puts it back on the default layout. Returns false when there is no
 * membership to write to.
 */
export async function setMemberPath(
  docId: string,
  userId: string,
  path: string | null
): Promise<boolean> {
  const { data, error } = await db()
    .from("members")
    .update({ path })
    .eq("doc_id", docId)
    .eq("user_id", userId)
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

/**
 * Leave a share: drop the member's own row. The document is untouched — this
 * is what a member's daemon does when they delete the file, since a member can
 * never delete the document itself. Returns false when there was no row.
 */
export async function removeMember(docId: string, userId: string): Promise<boolean> {
  const { data, error } = await db()
    .from("members")
    .delete()
    .eq("doc_id", docId)
    .eq("user_id", userId)
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}
