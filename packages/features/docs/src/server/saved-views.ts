import { supabase } from "@markbase/server/supabase";
import { getMarkdown, setMarkdown } from "@markbase/shared/docs";
import { viewFromYaml, viewPath, viewToYaml, type ViewSpec } from "@markbase/shared/docs/views";
import type { Actor } from "./auth";
import { readDocCrdt, editDocCrdt } from "./doc-crdt";
import { createDocument } from "./documents";

// Saved views: a view kept in a vault as the file `.markbase/views/<name>.yaml`
// (the vault's configuration, beside its documents, with history like any of
// them). A view is found by name among the vaults the account can open, and
// read fresh each time, so changing it changes the next answer.

const db = () => supabase.schema("docs");

export interface SavedView {
  id: string;
  vault_id: string;
  name: string;
  spec: ViewSpec;
}

export interface SavedViewEntry {
  id: string;
  vault_id: string;
  name: string;
  title: string;
  description: string | null;
  updated_at: string;
  /** Set when the file can't be read as a view. */
  error?: string;
}

type Row = { id: string; vault_id: string; path: string; content: string; owner_id: string; updated_at: string };

/** The view files the account can open: in its own vaults, or shared with it. */
async function viewRows(userId: string, opts: { name?: string; vaultId?: string | null }): Promise<Row[]> {
  let q = db()
    .from("documents")
    .select("id, vault_id, path, content, owner_id, updated_at")
    .is("deleted_at", null)
    .like("path", ".markbase/views/%.yaml");
  if (opts.name) q = q.eq("path", viewPath(opts.name));
  if (opts.vaultId) q = q.eq("vault_id", opts.vaultId);
  const { data, error } = await q.order("updated_at", { ascending: false });
  if (error) throw new Error(`Couldn't read saved views: ${error.message}`);
  const rows = (data ?? []) as Row[];
  const notMine = rows.filter((r) => r.owner_id !== userId).map((r) => r.id);
  let shared = new Set<string>();
  if (notMine.length) {
    const { data: m } = await db().from("doc_access").select("doc_id").eq("user_id", userId).in("doc_id", notMine);
    shared = new Set((m ?? []).map((x: { doc_id: string }) => x.doc_id));
  }
  return rows.filter((r) => r.owner_id === userId || shared.has(r.id));
}

const nameOf = (path: string) => path.slice(".markbase/views/".length, -".yaml".length);

async function readSpec(row: Row): Promise<{ spec: ViewSpec } | { error: string }> {
  const text = await readDocCrdt(row.id, row.content, getMarkdown);
  const parsed = viewFromYaml(text);
  // The file's name is the view's name, whatever the file says.
  return "error" in parsed ? parsed : { spec: { ...parsed.spec, name: nameOf(row.path) } };
}

/** Every saved view the account can open. */
export async function listSavedViews(userId: string, vaultId?: string | null): Promise<SavedViewEntry[]> {
  const rows = await viewRows(userId, { vaultId });
  return Promise.all(
    rows.map(async (row) => {
      const read = await readSpec(row);
      const base = { id: row.id, vault_id: row.vault_id, name: nameOf(row.path), updated_at: row.updated_at };
      return "error" in read
        ? { ...base, title: base.name, description: null, error: read.error }
        : { ...base, title: read.spec.title ?? base.name, description: read.spec.description ?? null };
    }),
  );
}

/**
 * A saved view by name. More than one vault holding a view of that name and
 * none named is ambiguous: the answer lists the vaults to choose from.
 */
export async function findSavedView(
  userId: string,
  name: string,
  vaultId?: string | null,
): Promise<{ view: SavedView } | { error: string; status: number; vaults?: string[] }> {
  const rows = await viewRows(userId, { name, vaultId });
  if (rows.length === 0) return { error: `No saved view called ${name}.`, status: 404 };
  if (rows.length > 1) {
    return { error: `More than one vault has a view called ${name}; say which (vault=…).`, status: 409, vaults: rows.map((r) => r.vault_id) };
  }
  const read = await readSpec(rows[0]);
  if ("error" in read) return { error: `The view ${name} can't be read: ${read.error}`, status: 422 };
  return { view: { id: rows[0].id, vault_id: rows[0].vault_id, name, spec: read.spec } };
}

/** Save a view in a vault the caller is in: a new file, or a new version of theirs there. In a team's vault each person has their own. */
export async function saveView(input: { actor: Actor & { userId: string }; vaultId: string; spec: ViewSpec; /** Asked before a new file is made; throws when it may not be. */ beforeCreate?: () => Promise<unknown> }): Promise<{ id: string; created: boolean }> {
  const yaml = viewToYaml(input.spec);
  const path = viewPath(input.spec.name);
  const { data: existing, error } = await db()
    .from("documents")
    .select("id, content")
    .eq("vault_id", input.vaultId)
    .eq("owner_id", input.actor.userId)
    .eq("path", path)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new Error(`Couldn't read the saved view: ${error.message}`);
  if (existing) {
    await editDocCrdt(existing.id as string, existing.content as string, { actor: input.actor, label: `Saved view ${input.spec.name}` }, (doc) => {
      setMarkdown(doc, yaml);
    });
    return { id: existing.id as string, created: false };
  }
  await input.beforeCreate?.();
  // The file is YAML, not markdown: it is stored as written, never through the
  // markdown serializer.
  const row = await createDocument({
    title: input.spec.title ?? input.spec.name,
    content: yaml,
    owner_id: input.actor.userId,
    by: input.actor,
    path,
    vault_id: input.vaultId,
  });
  return { id: row.id, created: true };
}
