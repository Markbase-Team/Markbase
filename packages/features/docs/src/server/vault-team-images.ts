import { supabase } from "@markbase/server/supabase";
import { inKnowledge } from "@markbase/shared/docs";
import { listAssets, type AssetRow } from "./assets";
import { docAssets, type DocAsset } from "./doc-assets";
import { shownTo } from "./doc-images";
import type { DocumentRow } from "./documents";
import type { VaultRow } from "./vaults";

// Whose images are whose in a team's vault.
//
// An image has no Private folder of its own: it is filed under assets/ and
// named by the documents that show it. So a person can see the ones they
// uploaded, the ones filed under Knowledge, and the ones shown by a document
// they can open. A document shows its author's images and the ones under
// Knowledge, never another person's: anyone can write `![](assets/image.png)`,
// and that must not open a teammate's private picture of that name.
//
// In a personal vault there is nobody to keep an image from.

const db = () => supabase.schema("docs");

/** The files of a vault that a document of `authorId`'s can show. */
export function assetsForDocument(vault: Pick<VaultRow, "kind">, authorId: string, assets: AssetRow[]): AssetRow[] {
  return vault.kind === "team" ? assets.filter((a) => a.owner_id === authorId || inKnowledge(a.path, "team")) : assets;
}

const PAGE = 1000;
/** Ids per query: they travel in the URL. */
const IDS = 200;

/**
 * The files a document shows to the team. What is under Knowledge is everyone's
 * already, so it is shown whoever put it in the text; any other only when its
 * author did (`shown`, doc-images.ts).
 */
export function docAssetsForTeam(docPath: string | null, markdown: string, files: AssetRow[], shown: ReadonlySet<string> | null): DocAsset[] {
  const chosen = new Set(docAssets(docPath, markdown, files, shown).map((a) => a.row.id));
  return docAssets(docPath, markdown, files, null).filter((a) => chosen.has(a.row.id) || inKnowledge(a.row.path, "team"));
}

type Written = Pick<DocumentRow, "id" | "owner_id" | "path" | "content" | "shown_images">;
const WRITTEN = "id, owner_id, path, content, shown_images";

/** The files of a vault that a person in it can see. */
export async function assetsForPerson(vault: VaultRow, userId: string): Promise<AssetRow[]> {
  const assets = await listAssets(vault.id);
  if (vault.kind !== "team") return assets;
  const { data, error } = await db().rpc("visible_documents", { me: userId, vault: vault.id }).select(WRITTEN).neq("owner_id", userId).is("deleted_at", null).or("content.like.*![*,content.ilike.*<img*,content.like.*pdf_file:*,content.like.*word_file:*,content.like.*powerpoint_file:*");
  if (error) throw error;
  const seen = new Set(assets.filter((a) => a.owner_id === userId || inKnowledge(a.path, "team")).map((a) => a.id));
  for (const doc of data as Written[]) {
    for (const { row } of docAssets(doc.path, doc.content, assetsForDocument(vault, doc.owner_id, assets), shownTo(userId, doc))) seen.add(row.id);
  }
  return assets.filter((a) => seen.has(a.id));
}

/**
 * What to do with a person's images once they have left: the ones their shared
 * documents show, and the ones filed under Knowledge, become the vault's
 * owner's, as those documents do. Worked out
 * before they leave, while it can still be told whose is which. The database
 * gives them their own row for each (docs.send_private_home), so the vault's
 * rows of the rest are dropped: nobody left in it may see those images.
 */
export async function settleImages(vault: VaultRow, userId: string): Promise<() => Promise<void>> {
  const theirs = (await listAssets(vault.id)).filter((a) => a.owner_id === userId);
  if (theirs.length === 0) return async () => {};
  const written: Written[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data } = await db().from("documents").select(WRITTEN).eq("vault_id", vault.id).eq("owner_id", userId).order("id").range(from, from + PAGE - 1).throwOnError();
    written.push(...(data as Written[]));
    if (data.length < PAGE) break;
  }

  return async () => {
    const stays = new Set<string>();
    for (let i = 0; i < written.length; i += IDS) {
      const { data } = await db().from("documents").select("id").eq("vault_id", vault.id).in("id", written.slice(i, i + IDS).map((d) => d.id)).throwOnError();
      for (const d of data) stays.add(d.id as string);
    }
    const keep = new Set(theirs.filter((a) => inKnowledge(a.path, "team")).map((a) => a.id));
    for (const d of written) if (stays.has(d.id)) for (const { row } of docAssets(d.path, d.content, theirs, shownTo(null, d))) keep.add(row.id);
    const kept = [...keep];
    for (let i = 0; i < kept.length; i += IDS) await db().from("assets").update({ owner_id: vault.owner_id }).in("id", kept.slice(i, i + IDS)).throwOnError();
    // Only the ones that were theirs when they left: they may be back by now.
    const rest = theirs.filter((a) => !keep.has(a.id)).map((a) => a.id);
    for (let i = 0; i < rest.length; i += IDS) await db().from("assets").delete().eq("vault_id", vault.id).in("id", rest.slice(i, i + IDS)).throwOnError();
  };
}
