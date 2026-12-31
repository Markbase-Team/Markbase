import { linesOf } from "./markdown";
import { DREAM_FOLDER, INDEX_PATH, isTemplate } from "./knowledge";

// Files that people lay out and the dream fills in.
//
// A template is an ordinary markdown file in `dream/Template`: its headings are
// the structure, and what stands under a heading says what belongs there. The
// dream writes a file of its own from it, at the same place in its folder, and
// never touches the template. Where a file is is the whole answer, as for
// Knowledge: there is no list of templates to disagree with. What a template
// says is no fact, so it is not in Knowledge, and the dream does not read one
// as a document.

export const TEMPLATE_FOLDER = `${DREAM_FOLDER}/Template`;

/** Where the file goes that is filled in from a template. Folders are kept: `dream/Template/Runbooks/Deploy.md` is filled in as `dream/Runbooks/Deploy.md`. */
export const filledPath = (template: string): string => `${DREAM_FOLDER}${template.slice(TEMPLATE_FOLDER.length)}`;

/** Does the dream fill in a file from the one at this path? A name in braces, `{customer}.md`, is for one file for each, which it cannot do yet. */
export const isFilledIn = (path: string | null | undefined): boolean => isTemplate(path) && !/[{}]/.test(path!) && filledPath(path!) !== INDEX_PATH;

/** The folder in the dream's that a template's file goes in, or "" for the dream's own. */
export const filledFolder = (template: string): string => template.split("/").slice(2, -1).join("/");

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

/** A template to start from. */
export interface ReadyMade {
  title: string;
  /** What it keeps, for whoever chooses. */
  about: string;
  content: string;
}

const laidOut = (readers: "team" | "outside", about: string, sections: readonly (readonly [heading: string, asks: string])[], lines?: number) =>
  [`---\nreaders: ${readers}\n${lines ? `lines: ${lines}\n` : ""}---`, `> ${about}`, ...sections.map(([heading, asks]) => `## ${heading}\n\n> ${asks}`)].join("\n\n") + "\n";

export const READY_MADE: readonly ReadyMade[] = [
  {
    title: "Decisions made",
    about: "Each decision, when it was made, and why.",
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
];
