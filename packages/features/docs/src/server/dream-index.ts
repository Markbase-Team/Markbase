import { createHash } from "node:crypto";
import { acceptedMarkdown, getMarkdown, INDEX_NAME, INDEX_PATH, offsetForQuote, type DreamFinding, type DreamPassage } from "@markbase/shared/docs";
import { linesOf } from "@markbase/shared/docs/markdown";
import { findingsOf } from "./conflicts";
import { readDocCrdt } from "./doc-crdt";
import { forgetPage } from "./dream-changes";
import { dreamFile, saveDreamPage } from "./dream-files";
import { filledLines } from "./dream-templates";
import { getDocument } from "./documents";
import { ownerDisplayName } from "./owner-name";

// A vault's index, `__index__.md`: the one file that says where to look for
// what. Agents read that part first. Above it stands what needs a person: what
// only they can say, which files are out of date, what was corrected. Code
// writes it, from what the dream found and what became of it since; only the
// last part is the dream's own (`start` in its result). It is never published
// or shared, so it may name any document of the vault.

/** The heading the dream's own lines are under. Markdream looks for it, to go on from what it said. */
const WHERE = "## Where to look";
/** A line that leads to the files of one folder that people laid out. */
const FIRST = /^- (.*, read|Read) this first: /;
/** What agents searched the vault for in vain. */
const MISSING = "## Asked for, and in no document";
/** Entries in one part. A person reads the first ones and comes back. */
const MOST = 12;
/** Things in one file that are said as one: they are marked where they stand, and a person goes through them there. */
const MANY = 3;

/** Its page id, the same on every run: a person who deletes it gets no other. */
export function indexPageId(vaultId: string): string {
  const hex = createHash("sha256").update(`start:${vaultId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const linkTo = (p: DreamPassage) => `[${flat(p.title).replace(/[[\]]/g, "") || "Untitled"}](${p.id})`;
const linksTo = (places: readonly DreamPassage[]) => [...new Set(places.map(linkTo))].join(", ");
const part = (heading: string, entries: readonly string[]) =>
  entries.length === 0 ? [] : [`${heading}\n\n${[...entries.slice(0, MOST), ...(entries.length > MOST ? [`- And ${entries.length - MOST} more.`] : [])].join("\n")}`];

/** One entry for each thing that is wrong, however many files it is in: the dream gives all of them the same reason. */
function byReason(findings: readonly DreamFinding[], places: (f: DreamFinding) => readonly DreamPassage[]): { reason: string; links: string }[] {
  const found = new Map<string, DreamPassage[]>();
  for (const f of findings) found.set(flat(f.reason), [...(found.get(flat(f.reason)) ?? []), ...places(f)]);
  return [...found].map(([reason, all]) => ({ reason, links: linksTo(all) }));
}

/** The entries of what is wrong in files: each reason with its files, and a file with many reasons of its own said once. */
function inFiles(findings: readonly DreamFinding[]): string[] {
  const all = byReason(findings, (f) => f.targets);
  const ofLinks = new Map<string, string[]>();
  for (const { reason, links } of all) ofLinks.set(links, [...(ofLinks.get(links) ?? []), reason]);
  return [...ofLinks].flatMap(([links, reasons]) => (reasons.length < MANY ? reasons.map((r) => `- ${r} In ${links}.`) : [`- ${reasons.length} things in ${links}. The first: ${reasons[0]}`]));
}

/** Does the dream's correction still wait for a person? One that was accepted, rejected or written over does not. */
async function waits(finding: DreamFinding): Promise<boolean> {
  const [{ id, new_text }] = finding.targets;
  const row = new_text === null ? null : await getDocument(id);
  if (!row) return false;
  const owner = await ownerDisplayName(row.owner_id);
  return readDocCrdt(row.id, row.content, (doc) => offsetForQuote(getMarkdown(doc), new_text!) !== null && offsetForQuote(acceptedMarkdown(doc, owner), new_text!) === null);
}

const MARK = / \((?:partly )?out of date\)(?=[,.;]|\s|$)/g;

/** Where to look, saying of each document when all or a part of it is out of date and still reads so: whoever goes there reads no further up. The dream's own lines come back with what was said before, which is said anew. */
function marked(lines: readonly string[], outdated: readonly DreamFinding[]): string[] {
  const whole = new Set(outdated.flatMap((f) => f.targets.filter((t) => t.anchor === null).map((t) => t.id)));
  const ids = new Set(outdated.flatMap((f) => f.targets.map((t) => t.id)));
  return lines.map((line) => [...ids].reduce((l, id) => l.replaceAll(`](${id})`, `](${id}) (${whole.has(id) ? "" : "partly "}out of date)`), line.replace(MARK, "")));
}

/** What the page says. `lines`: where to look for what. `missing`: what agents searched for and no document says. */
export async function indexText(vaultId: string, lines: readonly string[], missing: readonly string[] = []): Promise<string> {
  const findings = await findingsOf(vaultId);
  const open = findings.filter((f) => f.state === "open");
  const isWhole = (f: DreamFinding) => f.targets[0]?.anchor === null;
  const corrected: DreamFinding[] = [];
  for (const f of findings) if (f.state === "changed" && (await waits(f))) corrected.push(f);
  return [
    ...part("## Only you can say", byReason(open.filter((f) => f.kind === "conflict"), (f) => [...f.targets, ...f.evidence]).map(({ reason, links }) => `- ${reason} See ${links}.`)),
    ...part("## Files that are out of date", open.filter(isWhole).map((f) => `- ${linksTo(f.targets)}, replaced by ${linksTo(f.evidence)}. ${flat(f.reason)}`)),
    ...part("## Corrected, for you to accept or reject", inFiles(corrected)),
    ...part("## Out of date, for you to correct", inFiles(open.filter((f) => f.kind === "outdated" && !isWhole(f)))),
    ...part(MISSING, missing.map((topic) => `- ${flat(topic)}`)),
    ...(lines.length > 0 ? [`${WHERE}\n\n${marked(lines, open.filter((f) => f.kind === "outdated")).join("\n")}`] : []),
  ].join("\n\n");
}

/** Write the page as things are now. With no `lines` or no `missing` it keeps the ones it has, and with no `lines` it is not made when it is not there. */
export async function writeIndex(vaultId: string, lines?: readonly string[], missing?: readonly string[]): Promise<void> {
  const id = indexPageId(vaultId);
  const file = await dreamFile(vaultId, id);
  if (file?.deleted_at) return;
  const { lines: first, ids } = await filledLines(vaultId);
  if (!file && !lines && first.length === 0) return;
  const was = file ? await readDocCrdt(file.id, file.content, getMarkdown) : "";
  // Its own lines about filled files are written anew.
  const where = (lines ?? linesUnder(was, WHERE)).filter((line) => !FIRST.test(line) && !ids.some((id) => line.includes(`](${id})`)));
  const text = await indexText(vaultId, [...first, ...where], missing ?? linesUnder(was, MISSING).map((l) => l.slice(2)));
  if (!text && !file) return;
  const saved = await saveDreamPage(vaultId, { id, title: INDEX_NAME, content: text || "Nothing needs you now.", path: INDEX_PATH, untracked: true });
  // The next dream has nothing to read in it.
  if (saved.outcome !== "trashed") await forgetPage(vaultId, saved.docId);
}

/** The bullets under a heading, up to the next one. */
function linesUnder(text: string, heading: string): string[] {
  const all = linesOf(text);
  const at = all.indexOf(heading);
  if (at === -1) return [];
  const rest = all.slice(at + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  return rest.slice(0, end === -1 ? rest.length : end).filter((l) => l.startsWith("- "));
}
