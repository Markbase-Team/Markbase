// Which media a document actually asks for.
//
// A vault used to upload every image it could find, on the reasoning that a
// note's pictures belong beside it. Pointed at a source repository that meant
// 3,179 files and 791 MB — of which exactly 21 were referenced by any document.
// "Has an image extension" was standing in for "a picture attached to a note",
// and the two are not the same thing.
//
// The markdown says which files it needs. That is the whole input:
//
//     ![diagram](assets/d.png)        -> assets/d.png
//     <img src="../img/a.png">        -> resolved against the document's folder
//     app/build/.../faceMask.png      -> nothing references it, so it stays put
//
// FINDING a reference is easy; RESOLVING it is where this earns its tests. Get it
// wrong and an image a note really does reference silently fails to upload, which
// is a worse bug than uploading too much: it looks like nothing happened.
//
// Here in the isomorphic shared package rather than the node vault, because the API
// answers the same question for a MEMBER of a document — which of its vault's
// assets may this person fetch — and the answer has to be the one the daemon
// computes, or an image the daemon wants is one the API withholds.

import { imageRefs } from "./docs/media";
import { fileOf } from "./docs/office-file";

/**
 * Markdown image syntax and inline HTML. Both are common in real notes — Obsidian
 * writes the first, anything pasted from a webpage brings the second. A target
 * is on one line: a bracket or quote left open does not run on into the text
 * after it, which somebody else may have written.
 */
const IMAGE_RE = /!\[[^\]]*\]\(([^)\n]+)\)|<img\b[^>]*?\bsrc\s*=\s*["']([^"'\n]+)["']/gi;

/** Schemes that are not files in this vault. */
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/**
 * POSIX normalisation without node:path — `.` and `..` segments folded, with
 * a `..` that climbs past the root kept at the front so the caller can refuse
 * it (what `path.normalize` does too).
 */
function normalizePosix(p: string): string {
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === ".." && out.length > 0 && out[out.length - 1] !== "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

/** The file a reference names, as a path from wherever it is resolved, or null when that is not a file of ours. */
function namedBy(raw: string): string | null {
  // `![a](img.png "title")` — markdown allows a title after the URL.
  let ref = raw.trim().replace(/\s+["'(].*$/, "").trim();
  // `<a.png>` is legal markdown for a path with spaces.
  if (ref.startsWith("<") && ref.endsWith(">")) ref = ref.slice(1, -1);
  // Strip the fragment/query a reference may carry (`x.png#page=2`).
  ref = ref.split("#")[0].split("?")[0];
  if (!ref) return null;
  if (EXTERNAL.test(ref)) return null; // http:, https:, data:, mailto:, //cdn…

  // Written by a browser or an editor, so spaces arrive as %20. A path on disk
  // has the space, not the escape — decode before comparing to anything real.
  try {
    ref = decodeURIComponent(ref);
  } catch {
    // Not valid encoding (a literal % in a filename). Use it as written.
  }
  return ref;
}

/**
 * Resolve one reference against the document that contains it.
 *
 * Returns a vault-relative POSIX path, or null when it does not name a file we
 * could hold: an external URL, a bare anchor, or something that climbs out of the
 * vault with `../`.
 */
export function resolveRef(docPath: string, raw: string): string | null {
  const ref = namedBy(raw);
  if (ref === null) return null;

  // A leading slash means vault root, not filesystem root.
  //
  // The empty-dir case matters: a document AT the root has no folder, and
  // building `"" + "/" + ref` produced "/a.png", which the escape guard below
  // then rejected as absolute. Every root-level note lost its images.
  const dir = docPath.includes("/") ? docPath.slice(0, docPath.lastIndexOf("/")) : "";
  const joined = ref.startsWith("/") ? ref.slice(1) : dir ? `${dir}/${ref}` : ref;

  const resolved = normalizePosix(joined.split("\\").join("/"));
  // `../` that escapes the vault names a file we do not own.
  if (resolved.startsWith("../") || resolved === ".." || resolved.startsWith("/")) return null;
  return resolved || null;
}

/**
 * Every reference as WRITTEN in the markdown, unresolved. For a caller that
 * must resolve the same reference against two different document paths — a
 * shared document sits at the owner's path in their vault and at the member's
 * path in the member's folder, and the image it names has to be fetched from
 * the one and written to the other.
 */
export function rawRefsIn(markdown: string): string[] {
  const out: string[] = [];
  for (const m of markdown.matchAll(IMAGE_RE)) out.push(m[1] ?? m[2] ?? "");
  // A document that is a PDF, a Word document or a deck shows that file.
  const file = fileOf(markdown);
  if (file) out.push(file.path.split("/").map(encodeURIComponent).join("/")); // a name may hold what ends an address: ( # ?
  return out;
}

/** Every vault-relative path the given markdown references. */
export function refsIn(docPath: string, markdown: string): string[] {
  const out: string[] = [];
  for (const raw of rawRefsIn(markdown)) {
    const resolved = resolveRef(docPath, raw);
    if (resolved) out.push(resolved);
  }
  return out;
}

/**
 * What one reference asks for, however it is spelled: `![](a%20b.png)` and
 * `![](<a b.png> "title")` have one name. An `![[embed]]` has a name of its own,
 * because it is looked up another way (`embedResolver`) and may be another file.
 * Null for one that names no file of ours.
 */
export function refName(target: string, embed: boolean): string | null {
  return embed ? `![[${target.split("#")[0].trim()}` : namedBy(target);
}

/**
 * The name (`refName`) of every image and file the markdown shows, again for
 * each time it does. Both readings of the text count, because a document's files
 * are found by both (`docAssets`), and they differ on `![](<a(1).png>)`.
 */
export function refNames(markdown: string): string[] {
  const names = [...rawRefsIn(markdown).map((raw) => refName(raw, false)), ...imageRefs(markdown).map((r) => refName(r.target, r.embed !== null))];
  return names.filter((n) => n !== null);
}

/** The names in `after` more often than in `before`: put there again counts, so an owner can stand behind a name someone else typed first. */
export function namesAdded(before: string[], after: string[]): string[] {
  const left = new Map<string, number>();
  for (const n of before) left.set(n, (left.get(n) ?? 0) + 1);
  const added = new Set<string>();
  for (const n of after) {
    const count = left.get(n) ?? 0;
    if (count === 0) added.add(n);
    else left.set(n, count - 1);
  }
  return [...added];
}

/** The folder a document is in, "" at the vault root. */
function dirOf(docPath: string): string {
  return docPath.includes("/") ? docPath.slice(0, docPath.lastIndexOf("/")) : "";
}

function join(dir: string, name: string): string {
  return normalizePosix(dir ? `${dir}/${name}` : name);
}

/**
 * The folder Obsidian files a document's attachments in, from the vault's
 * `attachmentFolderPath` (`.obsidian/app.json`): `/` the vault root, `./` the
 * document's own folder, `./img` a folder beside it, `img` that folder at the root.
 */
export function attachmentDir(docPath: string, setting: string): string {
  const s = setting.trim();
  if (s === "./" || s === ".") return dirOf(docPath);
  if (s.startsWith("./")) return join(dirOf(docPath), s.slice(2));
  return normalizePosix(s);
}

/** Where to look for the files an embed may name. */
export interface EmbedFiles {
  /** Every vault-relative file path there is to find. */
  paths: Iterable<string>;
  /** The vault's `attachmentFolderPath`, when it has one. */
  attachmentFolder?: string | null;
}

/** Resolves an embed's target in one document: see `embedResolver`. */
export type EmbedResolver = (docPath: string, target: string) => string | null;

/**
 * Resolves Obsidian's `![[target]]` to the file it names, the way Obsidian
 * resolves it, or null when no file matches. Indexes `files` once, for every
 * embed of every document a caller has.
 *
 * Unlike `![](path)`, an embed is not a path relative to the document: Obsidian
 * writes the shortest name that is unique in the vault, usually the bare file
 * name. So it can only be resolved against the files there are:
 *
 *   1. a bare name in the vault's attachment folder;
 *   2. as written, from the document's folder and then from the vault root
 *      (a full or relative path, or a bare name beside the document);
 *   3. any file whose path the name ends, anywhere in the vault: `diagram.png`
 *      or a partial path like `attachments/diagram.png`. Shortest path first,
 *      then by name, so two readers with the same files pick the same one.
 *
 * Names compare ignoring case, as Obsidian's do; at steps 1 and 2 an exact
 * match wins over one that differs only in case.
 */
export function embedResolver(files: EmbedFiles): EmbedResolver {
  // Code-unit order, not the locale's: the daemon and the server must pick the same file.
  const all = [...new Set(files.paths)].sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  const exact = new Set(all);
  const folded = new Map<string, string>();
  for (const p of all) if (!folded.has(p.toLowerCase())) folded.set(p.toLowerCase(), p);
  const find = (candidate: string): string | null => {
    if (candidate === ".." || candidate.startsWith("../")) return null; // out of the vault
    return exact.has(candidate) ? candidate : (folded.get(candidate.toLowerCase()) ?? null);
  };

  return (docPath, target) => {
    const ref = normalizePosix(target.split("#")[0].trim().split("\\").join("/"));
    if (!ref) return null;
    const tries = [join(dirOf(docPath), ref), ref];
    if (!ref.includes("/") && files.attachmentFolder) {
      tries.unshift(join(attachmentDir(docPath, files.attachmentFolder), ref));
    }
    for (const t of tries) {
      const hit = find(t);
      if (hit) return hit;
    }
    const tail = `/${ref.toLowerCase()}`;
    return all.find((p) => `/${p.toLowerCase()}`.endsWith(tail)) ?? null;
  };
}

/** The file one `![[target]]` in the document at `docPath` names, or null. */
export function resolveEmbed(docPath: string, target: string, files: EmbedFiles): string | null {
  return embedResolver(files)(docPath, target);
}

/**
 * Where to write the file an embed names in a folder that does not have it yet:
 * the target as written, beside the document, which is where `embedResolver`
 * looks before the rest of the vault. Null when that is outside the folder. For a shared document's
 * copy, whose picture lives somewhere else in its owner's vault.
 */
export function embedPathBeside(docPath: string, target: string): string | null {
  const path = join(dirOf(docPath), target.split("#")[0].trim().split("\\").join("/"));
  return !path || path === ".." || path.startsWith("../") ? null : path;
}

/** Every vault file the given markdown's `![[…]]` embeds name. */
export function embedRefsIn(docPath: string, markdown: string, resolve: EmbedResolver): string[] {
  const out: string[] = [];
  for (const r of imageRefs(markdown)) {
    if (r.embed === null) continue;
    const resolved = resolve(docPath, r.target);
    if (resolved) out.push(resolved);
  }
  return out;
}

/**
 * What a document set references, deduplicated. Given the vault's files, its
 * `![[…]]` embeds too: those name a file by its name, so they resolve only
 * against what is there.
 */
export function referencedAssets(
  docs: Iterable<{ path: string; markdown: string }>,
  files?: EmbedFiles
): Set<string> {
  const out = new Set<string>();
  const resolve = files ? embedResolver(files) : null;
  for (const d of docs) {
    for (const ref of refsIn(d.path, d.markdown)) out.add(ref);
    if (resolve) for (const ref of embedRefsIn(d.path, d.markdown, resolve)) out.add(ref);
  }
  return out;
}
