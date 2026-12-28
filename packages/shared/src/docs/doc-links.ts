// Links between documents: which documents a text names, and which document of
// a vault each name means.
//
// Nothing stores these. A link is text (`[[Launch plan]]`, `[plan](Plan.md)`),
// so what a document links to is read from its markdown, and what links to it
// from everyone else's. The editor opens a link, and the sidebar lists a
// document's linked files, by the same answer.

export interface LinkableDoc {
  id: string;
  title: string;
  /** Vault-relative; null for a document made before paths existed. */
  path: string | null;
}

const noExt = (path: string) => path.replace(/\.md$/i, "");

/** The last path segment, minus a trailing `.md`. */
export function docBaseName(path: string): string {
  const p = noExt(path);
  return p.slice(p.lastIndexOf("/") + 1);
}

/**
 * Finds the document a reference names, like Obsidian: by id, then by path
 * (also an absolute one, or one relative to another document, by the part the
 * vault knows), then by file name anywhere, then by title. Case-insensitive,
 * `.md` optional. Built once for a list, so a file with a thousand links does
 * not walk the list a thousand times.
 */
export function docResolver<T extends LinkableDoc>(docs: readonly T[]): (ref: string) => T | null {
  const ids = new Map<string, T>();
  const paths = new Map<string, T>();
  const names = new Map<string, T>();
  const titles = new Map<string, T>();
  const first = (map: Map<string, T>, key: string, doc: T) => {
    if (key && !map.has(key)) map.set(key, doc);
  };
  for (const doc of docs) {
    ids.set(doc.id, doc);
    if (doc.path) {
      first(paths, noExt(doc.path).toLowerCase(), doc);
      first(names, docBaseName(doc.path).toLowerCase(), doc);
    }
    first(titles, doc.title.toLowerCase(), doc);
  }
  return (ref) => {
    const clean = ref.trim().replace(/^(?:\.\.?\/)+/, "").replace(/\/+$/, "");
    if (!clean) return null;
    const last = clean.slice(clean.lastIndexOf("/") + 1);
    const byId = ids.get(last);
    if (byId) return byId;
    const segments = noExt(clean).toLowerCase().split("/");
    for (let i = 0; i < segments.length; i++) {
      const hit = paths.get(segments.slice(i).join("/"));
      if (hit) return hit;
    }
    const name = docBaseName(clean).trim().toLowerCase();
    return names.get(name) ?? titles.get(name) ?? titles.get(noExt(clean).toLowerCase()) ?? null;
  };
}

const WIKI = /(?<!!)\[\[([^[\]\n]+?)\]\]/g;
const CODE = /^(```|~~~)[\s\S]*?^\1|`[^`\n]+`/gm;

/** A `[[wiki link]]` in a line of text. */
export interface WikiLinkHit {
  index: number;
  length: number;
  /** What it names, without the alias or the heading. */
  target: string;
  /** The words it asks to be shown as (`[[name|these]]`), or null. */
  label: string | null;
}

/** Every `[[name]]`, `[[name|label]]` and `[[name#heading]]` in a text. Not `![[embeds]]`. */
export function wikiLinksIn(text: string): WikiLinkHit[] {
  return [...text.matchAll(WIKI)].flatMap((m) => {
    const [name, ...label] = m[1].split("|");
    const target = name.split("#")[0].trim();
    return target ? [{ index: m.index, length: m[0].length, target, label: label.join("|").trim() || null }] : [];
  });
}

/** What a text's `[[wiki links]]` name, each once. Those in code are not links. */
export const wikiRefsIn = (markdown: string): string[] => [...new Set(wikiLinksIn(markdown.replace(CODE, "")).map((l) => l.target))];
const INLINE = /(?<!!)\[(?:[^\]\\\n]|\\.)*\]\((?:<([^>\n]+)>|([^)\s]+))[^)\n]*\)/g;

/** What a text links to inside the vault, as written, each once. */
export function docRefsIn(markdown: string): string[] {
  const text = markdown.replace(CODE, "");
  const refs = new Set<string>();
  for (const link of wikiLinksIn(text)) refs.add(link.target);
  for (const m of text.matchAll(INLINE)) {
    const target = (m[1] ?? m[2]).split("#")[0];
    if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//")) continue;
    try {
      refs.add(decodeURIComponent(target));
    } catch {
      refs.add(target);
    }
  }
  return [...refs];
}

/** A document linked with another one, and which way the link goes. */
export interface LinkedDoc extends LinkableDoc {
  updated_at: string;
  /** The open document links to it. */
  to: boolean;
  /** It links to the open document. */
  from: boolean;
}

/** One page of a document's linked files, most useful first, and how many there are. */
export interface LinkedDocs {
  total: number;
  to: number;
  from: number;
  /** How many match the search and the side asked for. */
  found: number;
  docs: LinkedDoc[];
}
