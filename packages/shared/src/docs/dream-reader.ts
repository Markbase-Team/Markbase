import { documentIdFromPath } from "../document-url";
import { citationQuotesAt, isCitationTarget } from "./citations";
import { wikiLinksIn } from "./doc-links";
import { linesOf } from "./markdown";
import { saysNothingFound } from "./templates";

// A page the dream wrote, as someone outside the vault may read it. For its
// owner every line names its source and quotes it. A reader outside may open
// neither, and both can tell what a private document says.

/** A dream page for readers, and the documents it rests on that they cannot open. */
export interface DreamForReaders {
  text: string;
  /** As the page links them, each once. */
  unpublished: string[];
}

/** The note Markdream puts above what rests on a change nobody has accepted, and how many lines it speaks of. */
const WAITING = /^\s*(?:[-*]\s)?\s*Not accepted yet: the (?:(?:(\d+) lines|line) below|next (?:sentence|\d+ sentences))\.\s*$/;
/** A link, with its words and its target. A title may hold brackets, and a path parentheses. */
const LINK = /(?<!!)\[((?:[^[\]\\\n]|\\.|\[[^[\]\n]*\])*)\]\((?:<([^>\n]+)>|((?:[^()\s]|\([^()\s]*\))+))[^)\n]*\)/g;

/** What a link names in its vault, or null when it leads out of it. */
function targetIn(href: string): string | null {
  if (isCitationTarget(href)) return href.split("#")[0];
  return URL.canParse(href) ? documentIdFromPath(new URL(href).pathname) : null;
}

/** `publicPath`: where a document or page of the vault is published, or null when it is not. */
export function dreamForReaders(markdown: string, publicPath: (target: string) => string | null): DreamForReaders {
  const unpublished = new Set<string>();
  const kept: string[] = [];
  let waiting = 0;
  for (const line of linesOf(markdown)) {
    const note = WAITING.exec(line);
    if (note) {
      waiting = Number(note[1] ?? 1);
      continue;
    }
    if (waiting > 0 && line.trim()) {
      waiting--;
      continue;
    }
    // What is still to be written is for its owner: a reader sees neither that nor its heading.
    if (saysNothingFound(line)) {
      while (kept.length > 0 && !kept.at(-1)!.trim()) kept.pop();
      if (/^#{1,6}\s/.test(kept.at(-1) ?? "")) kept.pop();
      continue;
    }
    const next = withoutPages(withoutSources(line, publicPath, unpublished), publicPath);
    if (next === line) kept.push(line);
    // What only named sources or pages has nothing left to say.
    else if (/[\p{L}\p{N}]/u.test(next.replace(/^\s*(?:[-*]\s+)?(?:see(?: also)?:?\s*)?/i, ""))) kept.push(next.replace(/(\S) {2,}/g, "$1 ").replace(/ +([.,;:])/g, "$1").trimEnd());
  }
  return { text: kept.join("\n"), unpublished: [...unpublished] };
}

/** A line without quotes, and with links only to what is published. */
function withoutSources(line: string, publicPath: (target: string) => string | null, unpublished: Set<string>): string {
  let out = "";
  let at = 0;
  for (const link of line.matchAll(LINK)) {
    const target = targetIn(link[2] ?? link[3]);
    if (target === null) continue;
    const end = link.index + link[0].length;
    const path = publicPath(decoded(target));
    if (path === null) unpublished.add(decoded(target));
    out += line.slice(at, link.index) + (path === null ? "" : `[${link[1]}](${path})`);
    at = end + (citationQuotesAt(line.slice(end))?.length ?? 0);
  }
  return out + line.slice(at);
}

/** A line whose `[[names]]` are only of pages that are published. */
function withoutPages(line: string, publicPath: (target: string) => string | null): string {
  const links = wikiLinksIn(line);
  if (links.every((l) => publicPath(l.target) !== null)) return line;
  const isList = /^\s*(?:[-*]\s+)?(?:see(?: also)?:?\s+)?\[\[[^\]]+\]\](?:,\s*\[\[[^\]]+\]\])*\.?\s*$/i.test(line);
  if (isList) {
    const first = links[0].index;
    return line.slice(0, first) + links.filter((l) => publicPath(l.target) !== null).map((l) => line.slice(l.index, l.index + l.length)).join(", ");
  }
  return links.reduceRight((s, l) => (publicPath(l.target) === null ? s.slice(0, l.index) + (l.label ?? "") + s.slice(l.index + l.length) : s), line);
}

function decoded(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}
