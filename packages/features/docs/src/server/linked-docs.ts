import { supabase } from "@markbase/server/supabase";
import { docBaseName, docRefsIn, docResolver, wikiRefsIn, type LinkableDoc, type LinkedDoc, type LinkedDocs } from "@markbase/shared/docs/doc-links";
import type { DocumentRow } from "./documents";

/** The API answers at most this many rows at once. */
const ROWS = 1000;

type Row = LinkableDoc & { updated_at: string; tab_group_id: string; position: number; /** Only when it was asked for. */ content?: string };

/** `text` as a LIKE pattern inside a PostgREST filter. */
function containing(text: string): string {
  const like = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
  return `content.ilike."${like.replace(/[\\"]/g, "\\$&")}"`;
}

/** The documents of a vault this person can open; with `naming`, those whose text has one of these in it, and that text. */
async function rowsOf(vaultId: string, userId: string, naming?: string[]): Promise<Row[]> {
  const rows: Row[] = [];
  let got: Row[];
  do {
    let query = supabase
      .schema("docs")
      .rpc("visible_documents", { me: userId, vault: vaultId })
      .select(`id,title,path,updated_at,tab_group_id,position${naming ? ",content" : ""}`)
      .is("deleted_at", null);
    if (naming) query = query.or(naming.map(containing).join(","));
    const { data, error } = await query.order("id").range(rows.length, rows.length + ROWS - 1);
    if (error) throw error;
    got = data as unknown as Row[];
    rows.push(...got);
  } while (got.length === ROWS);
  return rows;
}

/** The documents a text's `[[wiki links]]` name, as far as this person can open them. The vault is read only when there are any. */
export async function namedInWikiLinks(content: string, vaultId: string | null, userId: string): Promise<{ name: string; id: string; title: string }[]> {
  const names = wikiRefsIn(content);
  if (!vaultId || names.length === 0) return [];
  const resolve = docResolver(await rowsOf(vaultId, userId));
  return names.flatMap((name) => {
    const doc = resolve(name);
    return doc ? [{ name, id: doc.id, title: doc.title }] : [];
  });
}

/**
 * The files of its vault a document links to, and the ones that link to it, as
 * far as this person can open them. Linked both ways first, then the last
 * edited. The text of a document is read only when it has this one's name in it.
 */
export async function linkedDocs(
  doc: DocumentRow,
  userId: string,
  page: { side: "to" | "from" | null; search: string; skip: number; most: number },
): Promise<LinkedDocs> {
  if (!doc.vault_id) return { total: 0, to: 0, from: 0, found: 0, docs: [] };
  const names = [...new Set([doc.title, doc.path ? docBaseName(doc.path) : "", doc.id].filter(Boolean))];
  const naming = [...new Set(names.flatMap((name) => [name, encodeURI(name)]))];
  const [all, mentioning] = await Promise.all([rowsOf(doc.vault_id, userId), rowsOf(doc.vault_id, userId, naming)]);
  const resolve = docResolver(all);
  // A tab is part of its document, which is what the sidebar lists.
  const primary = new Map<string, Row>();
  for (const row of all) {
    const held = primary.get(row.tab_group_id);
    if (!held || row.position < held.position) primary.set(row.tab_group_id, row);
  }
  const linked = new Map<string, LinkedDoc>();
  const add = (row: Row | null, side: "to" | "from") => {
    const shown = row && primary.get(row.tab_group_id);
    if (!shown || shown.tab_group_id === doc.tab_group_id) return;
    const { id, title, path, updated_at } = shown;
    const at = linked.get(id) ?? { id, title, path, updated_at, to: false, from: false };
    linked.set(id, { ...at, [side]: true });
  };
  for (const ref of docRefsIn(doc.content)) add(resolve(ref), "to");
  for (const row of mentioning) {
    if (docRefsIn(row.content!).some((ref) => resolve(ref)?.id === doc.id)) add(row, "from");
  }
  const every = [...linked.values()].sort(
    (a, b) => Number(b.to && b.from) - Number(a.to && a.from) || b.updated_at.localeCompare(a.updated_at),
  );
  const wanted = page.search.trim().toLowerCase();
  const found = every.filter((d) => (!page.side || d[page.side]) && (!wanted || `${d.title} ${d.path ?? ""}`.toLowerCase().includes(wanted)));
  return {
    total: every.length,
    to: every.filter((d) => d.to).length,
    from: every.filter((d) => d.from).length,
    found: found.length,
    docs: found.slice(page.skip, page.skip + page.most),
  };
}
