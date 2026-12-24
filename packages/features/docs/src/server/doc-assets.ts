import { embedResolver, rawRefsIn, refName, resolveRef, type EmbedResolver } from "@markbase/shared/asset-refs";
import { imageRefs, isExternalRef, type ImageRef } from "@markbase/shared/docs";
import type { AssetRow } from "./assets";

// Which vault files a document shows, and which image in its text names each.
//
// The one answer for every reader and every surface: the editor (owner, member,
// guest, the desktop app), a published page, and the daemon writing a shared
// document's files to a member's folder all ask `GET /assets?doc=` and get it
// from here. Each surface used to answer it for itself, and each got it wrong
// for somebody: the editor only for the vault's owner, the published page for
// everyone.

/** A vault file a document shows, with the image targets, as written, that name it. */
export interface DocAsset {
  row: AssetRow;
  /** Each `![…](target)` in the text that resolves to this file. Empty for one named only by `<img src>`. */
  targets: string[];
}

const ROOT_DOC = "untitled.md";

/**
 * The file one image names.
 *
 * Relative to the document's folder first, as Obsidian and the daemon read it.
 * Then from the vault root: the editor files a pasted image under the root's
 * `assets/` and writes that path, whatever folder the document is in.
 *
 * An Obsidian `![[diagram.png]]` names a file by its name, resolved as the
 * daemon resolves it (`embedResolver`) against the files the vault holds. The
 * vault's attachment-folder setting stays on the person's disk, so it plays no
 * part here: the files the vault holds are the ones the daemon chose to upload.
 */
function fileFor(
  docPath: string,
  { target, embed }: ImageRef,
  byPath: Map<string, AssetRow>,
  resolveEmbed: EmbedResolver
): AssetRow | null {
  if (isExternalRef(target)) return null;
  if (embed !== null) return byPath.get(resolveEmbed(docPath, target) ?? "") ?? null;
  for (const from of [docPath, ROOT_DOC]) {
    const path = resolveRef(from, target);
    const row = path ? byPath.get(path) : undefined;
    if (row) return row;
  }
  return null;
}

/**
 * The vault files `markdown` shows, in the vault's own order, each with its
 * targets. `shown` are the names a reader who does not own the document may
 * follow (`shownTo`, doc-images.ts); null is all of them.
 */
export function docAssets(docPath: string | null, markdown: string, vaultAssets: AssetRow[], shown: ReadonlySet<string> | null): DocAsset[] {
  const may = (target: string, embed: boolean) => shown === null || shown.has(refName(target, embed) ?? "");
  const path = docPath ?? ROOT_DOC;
  const byPath = new Map(vaultAssets.map((a) => [a.path, a]));
  const targets = new Map<string, string[]>();
  // Every file the text references, `<img src>` included: what the daemon fetches.
  for (const raw of rawRefsIn(markdown)) {
    const p = resolveRef(path, raw);
    if (p && byPath.has(p) && may(raw, false)) targets.set(p, []);
  }
  // The targets a reader's editor sees, so it can show each one.
  const resolveEmbed = embedResolver({ paths: byPath.keys() });
  for (const ref of imageRefs(markdown)) {
    const { target } = ref;
    if (!may(target, ref.embed !== null)) continue;
    const row = fileFor(path, ref, byPath, resolveEmbed);
    if (!row) continue;
    const named = targets.get(row.path) ?? [];
    if (!named.includes(target)) named.push(target);
    targets.set(row.path, named);
  }
  return vaultAssets.flatMap((row) => {
    const named = targets.get(row.path);
    return named ? [{ row, targets: named }] : [];
  });
}

/** The file a document shows for `target` (as written, or its vault path), or null. */
export function docAssetFor(assets: DocAsset[], target: string): AssetRow | null {
  return assets.find((a) => a.targets.includes(target) || a.row.path === target)?.row ?? null;
}
