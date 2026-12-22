// Notes brought in from another app, as the documents they become.
//
// Two sources, both a set of markdown files with paths:
//   - an Obsidian vault, picked as a folder (the browser prefixes every path
//     with the folder's own name, and the folder carries .obsidian and .trash)
//   - a Notion export ("Markdown & CSV"), where every file and folder name ends
//     in the page's 32 character id, and the links between pages carry it too.
// The result is what POST /api/v1/docs takes: a path in the vault, a title and
// the markdown. Pure, so the browser upload and any later importer agree.

export type ImportSource = "obsidian" | "notion";

/** A file as it was picked or unzipped: its path with "/" separators, and its text. */
export interface PickedFile {
  path: string;
  text: string;
}

/** A document to create. */
export interface ImportedNote {
  path: string;
  title: string;
  content: string;
}

/** " 1a2b…" (32 hex) at the end of a Notion name, before any extension. */
const NOTION_ID = / [0-9a-f]{32}(?=\.[a-z0-9]+$|$)/i;

/** A Notion name without its page id: "Plan 1a2b…e.md" is "Plan.md". */
export function withoutNotionId(segment: string): string {
  return segment.replace(NOTION_ID, "");
}

/** A link target in a Notion export, without the ids: "Team%20abc…/Plan%20def….md". */
function notionLink(target: string): string {
  return target
    .split("/")
    .map((s) => {
      let decoded = s;
      try {
        decoded = decodeURIComponent(s);
      } catch {
        // not encoded; keep it as it is
      }
      return encodeURIComponent(withoutNotionId(decoded)).replace(/%2F/gi, "/");
    })
    .join("/");
}

/** Markdown with every relative link's Notion ids removed, so links still find their page. */
export function withoutNotionLinkIds(markdown: string): string {
  return markdown.replace(/\]\(([^)\s]+)\)/g, (whole, target: string) =>
    /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#") ? whole : `](${notionLink(target)})`
  );
}

/** Should this path be left behind: not markdown, or inside a hidden folder (.obsidian, .trash, .git)? */
function skipped(path: string): boolean {
  return !/\.md$/i.test(path) || path.split("/").some((s) => s.startsWith("."));
}

/** The title of a note: its file name without ".md", as Obsidian and Notion show it. */
function titleOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
}

/** The part of every path the files share as a top folder ("My Vault/"), or "". */
function sharedTop(paths: string[]): string {
  const tops = new Set(paths.map((p) => (p.includes("/") ? p.split("/")[0] : "")));
  if (tops.size !== 1) return "";
  const [top] = [...tops];
  return top ? `${top}/` : "";
}

/** `path`, or "Name 2.md", "Name 3.md"… if it is taken; then it is taken. */
function unique(path: string, taken: Set<string>): string {
  let candidate = path;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = path.replace(/\.md$/i, ` ${n}.md`);
  taken.add(candidate.toLowerCase());
  return candidate;
}

/** The notes these files hold, ready to create. Hidden folders and other file types are left out. */
export function importedNotes(files: PickedFile[], source: ImportSource): ImportedNote[] {
  const kept = files.filter((f) => !skipped(f.path));
  const top = sharedTop(kept.map((f) => f.path));
  const taken = new Set<string>();
  return kept.map((f) => {
    let path = f.path.slice(top.length);
    let content = f.text;
    if (source === "notion") {
      path = path.split("/").map(withoutNotionId).join("/");
      content = withoutNotionLinkIds(content);
    }
    // Two Notion pages of one name in one place are one path once the ids go.
    path = unique(path, taken);
    return { path, title: titleOf(path), content };
  });
}
