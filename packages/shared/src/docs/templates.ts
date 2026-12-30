import { linesOf } from "./markdown";
import { inKnowledge, KNOWLEDGE, type VaultKind } from "./knowledge";

// Files that people lay out and the dream fills in.
//
// A template is an ordinary markdown file in a folder called `_template`: its
// headings are the structure, and what stands under a heading says what belongs
// there. The dream writes a file of its own from it, in the folder around
// `_template`, and never touches the template. Where a file is is the whole
// answer, as for Knowledge: there is no list of templates to disagree with.
// What a template says is no fact, so the dream does not read one as a document.

export const TEMPLATE_FOLDER = "_template";

const IN_TEMPLATES = /(^|\/)_template\//;

/** Is this file one that says how another is laid out? */
export const isTemplate = (path: string | null | undefined): boolean => IN_TEMPLATES.test(path ?? "");

/** Does the dream read a person's document at this path, as one that says something? */
export const readByDream = (path: string | null | undefined, kind: VaultKind): boolean => inKnowledge(path, kind) && !isTemplate(path);

/** Does the dream fill in a file from the one at this path? In a team's vault only from one the team can see. A name in braces, `{customer}.md`, is for one file for each, which it cannot do yet. */
export const isFilledIn = (path: string | null | undefined, kind: VaultKind): boolean => isTemplate(path) && inKnowledge(path, kind) && !/[{}]/.test(path!);

/** Where the file goes that is filled in from a template. */
export const filledPath = (template: string): string => template.replace(IN_TEMPLATES, "$1");

/** The folder the file goes in that is filled in from a template, or "" for the vault's root. Folders inside `_template` are kept: `_template/Runbooks/Deploy.md` goes in `Runbooks`. */
export const filledFolder = (template: string): string => filledPath(template).split("/").slice(0, -1).join("/");

/** Such a folder as a person is told of it. That it is in Knowledge goes without saying. */
export const folderLabel = (folder: string): string => (folder.startsWith(`${KNOWLEDGE}/`) ? folder.slice(KNOWLEDGE.length + 1) : folder) || "This vault";

/** What a section says when no document says anything for it. Markdream writes these words: change both together. */
const NOTHING_FOUND = ["Nothing found yet.", "还没有找到相关内容。"];
export const saysNothingFound = (line: string): boolean => NOTHING_FOUND.includes(line.trim());

const HEADING = /^#{1,6}\s/;

/** A filled file without what these documents said. A section that loses all it had says that nothing was found, so the file keeps its shape. */
export function filledWithout(text: string, docIds: readonly string[]): string {
  const cites = (line: string) => docIds.some((id) => line.includes(`](${id})`));
  const lines = linesOf(text);
  if (!lines.some(cites)) return text;
  const nothing = /\p{Script=Han}/u.test(lines.filter((l) => HEADING.test(l)).join("")) ? NOTHING_FOUND[1] : NOTHING_FOUND[0];
  const out: string[] = [];
  let part: string[] = [];
  const end = () => {
    const left = part.filter((l) => !cites(l));
    // The note above a line speaks of the line, and goes with it.
    const said = left.filter((l) => !/^\s*(?:[-*]\s)?\s*Not accepted yet: /.test(l));
    if (left.length === part.length) out.push(...part);
    else if (said.some((l) => l.trim())) out.push(...said);
    else out.push("", nothing, "");
    part = [];
  };
  for (const line of lines) {
    if (!HEADING.test(line)) {
      part.push(line);
      continue;
    }
    end();
    out.push(line);
  }
  end();
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Folders to start from. */
export interface ReadyMade {
  name: string;
  /** Who reads it, for whoever chooses. */
  about: string;
  files: { title: string; content: string }[];
}

const laidOut = (readers: "team" | "outside", about: string, sections: readonly (readonly [heading: string, asks: string])[], lines?: number) =>
  [`---\nreaders: ${readers}\n${lines ? `lines: ${lines}\n` : ""}---`, `> ${about}`, ...sections.map(([heading, asks]) => `## ${heading}\n\n> ${asks}`)].join("\n\n") + "\n";

export const READY_MADE: readonly ReadyMade[] = [
  {
    name: "Decisions",
    about: "Each decision, when it was made, and why.",
    files: [
      {
        title: "Decisions made",
        content: laidOut(
          "team",
          "Every decision the team made, so nobody has to ask again.",
          [
            ["Decisions", "One line each, the newest first: the date it was made, the decision in one sentence, then Why: and the reason. Write \"date not found\" or \"reason not found\" where no document gives one. Only what was decided, no proposal and no open question."],
            ["History", "Decisions that a later one replaced, in the same form, with what replaced each one and when."],
          ],
          100,
        ),
      },
    ],
  },
];
