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

const levelOf = (line: string): number => /^(#{1,6})\s/.exec(line)?.[1]?.length ?? 0;

/** A filled file without what these documents said. A section that loses all it had goes with its heading, as in a file the dream writes: "" when nothing is left. */
export function filledWithout(text: string, docIds: readonly string[]): string {
  const cites = (line: string) => docIds.some((id) => line.includes(`](${id})`));
  const lines = linesOf(text);
  if (!lines.some(cites)) return text;
  const parts: { level: number; heading: string[]; said: string[]; cut: boolean }[] = [{ level: 0, heading: [], said: [], cut: false }];
  for (const line of lines) {
    const level = levelOf(line);
    if (level > 0) parts.push({ level, heading: [line], said: [], cut: false });
    else parts.at(-1)!.said.push(line);
  }
  for (const part of parts) {
    part.cut = part.said.some(cites);
    // The note above a line speaks of the line, and goes with it.
    if (part.cut) part.said = part.said.filter((l) => !cites(l) && !/^\s*(?:[-*]\s)?\s*Not accepted yet: /.test(l));
  }
  const left = parts.filter(({ level }, i) => {
    if (level === 0) return true;
    const next = parts.findIndex((p, j) => j > i && p.level <= level);
    const under = parts.slice(i, next === -1 ? undefined : next);
    return !under.some((p) => p.cut) || under.some((p) => p.said.some((l) => l.trim()));
  });
  return left
    .flatMap((p) => [...p.heading, ...(p.cut && p.said.at(-1)?.trim() ? [...p.said, ""] : p.said)])
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A template to start from. */
export interface ReadyMade {
  title: string;
  /** What it keeps, for whoever chooses. */
  about: string;
  content: string;
}

/** A template's text: who reads the file, what it is for, and its headings with what belongs under each. */
export const laidOut = (readers: "team" | "outside", about: string, sections: readonly (readonly [heading: string, asks: string])[], lines?: number): string =>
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

/** What a new template says, as an example to write over. */
export const NEW_TEMPLATE = laidOut("team", "Say in a sentence what this file is for. Dream fills it in once you change this example.", [
  ["Your first heading", "Say what belongs here, in plain words. For example: every customer we talked to, with the date and what they asked for."],
  ["Your second heading", "Add as many headings as you want, each with a line like this one."],
]);

/** Has nobody written in this template yet? There is nothing to fill in. */
export const isUnwritten = (text: string): boolean => text.trim() === NEW_TEMPLATE.trim();
