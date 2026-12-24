import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { relativeTime } from "@markbase/ui/relative-time";
import { diffTokens, forEachChangeUnit, unitText, unitWords, type ChangeTouch, type EventActor, type RemovedRun, type TextRun, type UnitChange } from "@markbase/shared/docs";

// The revisions (track changes: what nobody accepted yet), marked in the text
// itself and never written into the document: ProseMirror decorations only.
//
//   added    the block tinted green
//   changed  the old words struck through in red and the new ones in green,
//            inline; a paragraph mostly rewritten keeps its chip alone, since
//            a wall of red and green reads worse than none
//   format   the same words in other marks: a dotted underline
//   removed  one collapsed red line, "2 lines removed by Codex", that opens
//            to the text that was there
//
// Every changed line has a small chip after its last word. It opens to one
// Accept and one Reject for that line alone. The text already shows what
// changed, so the panel does not say it again; only what the text leaves out
// is there (a line mostly rewritten: the old words struck, then the new). The
// versions in between stay behind "History", asked for when it is opened, not
// before: most are never opened.
//
// Changes next to each other by the same people are a run. A line above the
// run says who and how many, with Accept all and Reject all for the run, and
// the chips in it leave the name out.

/** One changed block's history since the baseline, oldest first. */
export type LoadHistory = (index: number) => Promise<ChangeTouch[]>;

/** Accept or reject revisions, by id: `u<index>` for a unit, `r<index>` for the units removed before it. */
export type Review = (way: "accept" | "reject", ids: string[]) => Promise<void>;

export interface ChangeMarks {
  units: readonly UnitChange[];
  removed: readonly RemovedRun[];
  /** Where the chips get a line's history when it is asked for. Without it they show before and after alone. */
  history?: LoadHistory;
  /** Accept and reject from the marks. Without it, the marks only show. */
  review?: Review;
}

/** Accept and Reject for these revisions. `all`: the words say how many there are. */
function reviewButtons(ids: string[], review: Review, all = false): HTMLElement {
  const row = el("div", "doc-change-review");
  const which = all ? ` all ${ids.length}` : "";
  for (const way of ["accept", "reject"] as const) {
    const button = el("button", `doc-change-review-${way}`, `${way === "accept" ? "Accept" : "Reject"}${which}`);
    button.type = "button";
    button.addEventListener("click", (e) => {
      e.preventDefault();
      for (const b of row.querySelectorAll("button")) b.disabled = true;
      void review(way, ids).finally(() => {
        for (const b of row.querySelectorAll("button")) b.disabled = false;
      });
    });
    row.appendChild(button);
  }
  return row;
}

/** The marks, with what each marked unit said when they came: what Accept keeps. */
interface Marked {
  marks: ChangeMarks;
  now: ReadonlyMap<number, string>;
}

const marksKey = new PluginKey<Marked | null>("docInlineChanges");

/** Colors an author keeps across documents, picked from their name. */
const PALETTE = ["#9cb800", "#3b82f6", "#a855f7", "#f97316", "#14b8a6", "#ec4899"] as const;

export function authorColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

/** "Jessie's Claude" → "C", "Sam" → "S": the agent, when it is someone's. */
export function initialOf(actor: EventActor): string {
  const name = actor.agent ? actor.name.replace(/^.*'s /, "") : actor.name;
  return (name.trim()[0] ?? "?").toUpperCase();
}

/** "Claude", "Claude, Codex", "Claude, Codex +1". */
export function namesOf(authors: readonly EventActor[]): string {
  const shown = authors.slice(0, 2).map((a) => a.name).join(", ");
  return authors.length > 2 ? `${shown} +${authors.length - 2}` : shown;
}

/** A paragraph whose words mostly changed shows its chip alone, not a strike through every word. */
const INLINE_LIMIT = 0.6;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function avatars(authors: readonly EventActor[]): HTMLElement {
  const wrap = el("span", "doc-change-avatars");
  for (const a of authors.slice(0, 3)) {
    const dot = el("span", a.agent ? "doc-change-avatar doc-change-avatar--agent" : "doc-change-avatar", initialOf(a));
    dot.style.backgroundColor = authorColor(a.name);
    wrap.appendChild(dot);
  }
  return wrap;
}

const KIND_WORDS = { added: "added", changed: "changed", format: "formatting" } as const;

/** The words on a line's chip. In a run the line above it has the name already. */
export function chipLabel(u: UnitChange, now: string, inRun = false): string {
  // Its words are gone and the line is still there, an empty bullet: to the reader, removed.
  const what = u.was && !now ? "removed" : KIND_WORDS[u.kind];
  return inRun ? what[0].toUpperCase() + what.slice(1) : `${namesOf(u.authors)} · ${what}`;
}

function uniqueByName(actors: readonly EventActor[]): EventActor[] {
  const seen = new Set<string>();
  return actors.filter((a) => (seen.has(a.name) ? false : (seen.add(a.name), true)));
}

/** What a line's marks in the text leave out, for its panel; null when they show the change whole. */
function notInText(u: UnitChange, now: string): HTMLElement | null {
  if (u.kind === "format") return el("p", "doc-change-pop-what", "Same words, new formatting.");
  if (u.kind !== "changed" || u.was === null) return null;
  const segments = diffTokens(u.was, now);
  if (isRewritten(u.was, now, segments)) {
    const line = el("p", "doc-change-pop-what");
    line.append(el("del", "doc-change-del", u.was), " ", el("ins", "doc-change-ins", now));
    return line;
  }
  return segments.some((s) => s.added || s.removed) ? null : el("p", "doc-change-pop-what", "Only the spacing changed.");
}

/** The link that opens a line's versions under it, asked for the first time, and again after one that failed. */
function historyToggle(index: number, load: LoadHistory, resized: () => void): { button: HTMLButtonElement; list: HTMLElement } {
  const button = el("button", "doc-change-history-toggle", "History");
  button.type = "button";
  button.setAttribute("aria-expanded", "false");
  const list = el("ol", "doc-change-history");
  list.hidden = true;
  let asked = false;
  button.addEventListener("click", (e) => {
    e.preventDefault();
    list.hidden = !list.hidden;
    button.setAttribute("aria-expanded", String(!list.hidden));
    resized();
    if (list.hidden || asked) return;
    asked = true;
    list.replaceChildren();
    void showHistory(list, () => load(index)).then((came) => {
      asked = came;
      resized();
    });
  });
  return { button, list };
}

/** Keep an open panel inside the text's own width: a chip sits at the end of its line, often near the right edge. */
function keepInside(details: HTMLElement, pop: HTMLElement): void {
  pop.style.left = "0px";
  const text = details.closest(".ProseMirror")?.getBoundingClientRect();
  const box = pop.getBoundingClientRect();
  if (!text) return;
  const over = box.right - text.right;
  if (over > 0) pop.style.left = `${-Math.min(over, box.left - text.left)}px`;
}

/** One changed line's chip: Accept and Reject, and its history behind a link. */
function chip(u: UnitChange, now: string, inRun: boolean, load?: LoadHistory, review?: Review): HTMLElement {
  const details = el("details", u.churn ? "doc-change-chip doc-change-chip--churn" : "doc-change-chip");
  details.contentEditable = "false";
  // One open at a time: the browser closes the others of the same name.
  details.setAttribute("name", "doc-change-chip");
  const summary = el("summary", inRun ? "doc-change-chip-plain" : "");
  if (!inRun) summary.appendChild(avatars(u.authors));
  summary.appendChild(el("span", "", chipLabel(u, now, inRun)));
  details.appendChild(summary);
  const pop = el("div", "doc-change-pop");
  if (u.churn) pop.appendChild(el("p", "doc-change-pop-note", "Changed back and forth by several authors. Worth a look."));
  const what = notInText(u, now);
  if (what) pop.appendChild(what);
  const foot = el("div", "doc-change-pop-foot");
  if (review) foot.appendChild(reviewButtons([`u${u.index}`], review));
  pop.appendChild(foot);
  if (load) {
    const { button, list } = historyToggle(u.index, load, () => keepInside(details, pop));
    foot.appendChild(button);
    pop.appendChild(list);
  }
  details.appendChild(pop);
  details.addEventListener("toggle", () => {
    if (details.open) keepInside(details, pop);
  });
  return details;
}

/** The line above a run: who, how many, and Accept all and Reject all for the run. */
function runHeader(run: Run, review?: Review): HTMLElement {
  const head = el("div", "doc-change-run");
  head.contentEditable = "false";
  const who = el("span", "doc-change-run-who");
  who.appendChild(avatars(run.authors));
  who.appendChild(el("span", "", `${namesOf(run.authors)} · ${run.ids.length} changes`));
  head.appendChild(who);
  if (review) head.appendChild(reviewButtons(run.ids, review, true));
  return head;
}

/** The versions of one line, once they come. False when they could not. */
async function showHistory(list: HTMLElement, load: () => Promise<ChangeTouch[]>): Promise<boolean> {
  const waiting = el("li", "doc-change-history-row doc-change-history-wait", "Loading…");
  list.appendChild(waiting);
  let touches: ChangeTouch[];
  try {
    touches = await load();
  } catch {
    waiting.textContent = "Couldn't load the history. Close and open to try again.";
    return false;
  }
  waiting.remove();
  for (const t of touches) {
    const row = el("li", "doc-change-history-row");
    const who = el("span", "doc-change-history-who", `v${t.version} · ${t.actor.name}`);
    who.style.color = authorColor(t.actor.name);
    row.appendChild(who);
    row.appendChild(el("span", "doc-change-history-when", relativeTime(t.at)));
    row.appendChild(el("span", "doc-change-history-text", t.text || "(empty)"));
    list.appendChild(row);
  }
  return true;
}

/** The collapsed marker for lines that were there and are gone. */
function removedMarker(run: RemovedRun, review?: Review): HTMLElement {
  const details = el("details", "doc-change-removed");
  details.contentEditable = "false";
  const n = run.texts.length;
  details.appendChild(el("summary", "", `${n} ${n === 1 ? "line" : "lines"} removed by ${namesOf(run.authors)}`));
  const body = el("div", "doc-change-removed-body");
  for (const text of run.texts) body.appendChild(el("del", "", text || "(empty line)"));
  if (review) body.appendChild(reviewButtons([`r${run.before}`], review));
  details.appendChild(body);
  return details;
}

/** Where each piece of a unit's words is in the document, so an offset in its text becomes a position. */
function textRuns(node: PMNode, unitPos: number): TextRun[] {
  return unitWords(node).runs.map((r) => ({ ...r, pos: unitPos + 1 + r.pos }));
}

/** Whether most of the old words are gone: rewritten, not reworded. An emptied line is not: the text shows what was there. */
function isRewritten(was: string, now: string, segments: readonly { value: string; removed?: boolean }[]): boolean {
  const gone = segments.filter((s) => s.removed).reduce((n, s) => n + s.value.length, 0);
  return now !== "" && was.length > 0 && gone / was.length > INLINE_LIMIT;
}

/** Where a unit's words start, or would: inside its first line, not before it, so a mark there is on the line. */
function startOfWords(node: PMNode, unitPos: number): number {
  let start = unitPos + 1;
  if (node.isTextblock) return start;
  let found = false;
  node.descendants((child, pos) => {
    if (found) return false;
    if (child.isTextblock) {
      start = unitPos + 1 + pos + 1;
      found = true;
    }
    return !found;
  });
  return start;
}

function posAt(runs: readonly TextRun[], offset: number, fallback: number): number {
  const run = runs.find((r) => offset <= r.start + r.len) ?? runs.at(-1);
  return run ? run.pos + Math.min(Math.max(offset - run.start, 0), run.len) : fallback;
}

/** The old words struck through and the new ones highlighted, inside one changed unit. */
function wordMarks(was: string, node: PMNode, unitPos: number, key: string): Decoration[] {
  const now = unitText(node);
  const segments = diffTokens(was, now);
  // Struck and green word by word reads worse than none: its chip has the two whole.
  if (isRewritten(was, now, segments)) return [];
  const runs = textRuns(node, unitPos);
  const out: Decoration[] = [];
  let offset = 0;
  segments.forEach((s, i) => {
    if (s.removed) {
      const del = el("del", "doc-change-del", s.value);
      del.contentEditable = "false";
      out.push(Decoration.widget(posAt(runs, offset, startOfWords(node, unitPos)), del, { side: -1, key: `${key}:del:${i}:${s.value}`, ignoreSelection: true }));
      return;
    }
    const end = offset + s.value.length;
    if (s.added && s.value.trim()) {
      for (const r of runs) {
        const from = Math.max(offset, r.start);
        const to = Math.min(end, r.start + r.len);
        if (from < to) out.push(Decoration.inline(r.pos + from - r.start, r.pos + to - r.start, { class: "doc-change-ins" }));
      }
    }
    offset = end;
  });
  return out;
}

/** Two or more changes next to each other, by the same people. */
export interface Run {
  /** Its revisions, in the order they sit in the text. */
  ids: string[];
  authors: readonly EventActor[];
}

/**
 * Every change, in runs of the ones next to each other by the same people.
 * Lines removed between two changed ones are part of the run. A line changed
 * back and forth is never in one: it is worth its own look.
 */
export function runsOf(marks: Pick<ChangeMarks, "units" | "removed">): Run[] {
  const who = (authors: readonly EventActor[]) => authors.map((a) => a.name).join("\n");
  // Where each starts and ends, in units of the text: removed lines take up none.
  const all = [
    ...marks.units.map((u) => ({ id: `u${u.index}`, from: u.index, to: u.index + 1, authors: u.authors, alone: u.churn })),
    ...marks.removed.map((r) => ({ id: `r${r.before}`, from: r.before, to: r.before, authors: r.authors, alone: false })),
  ].sort((a, b) => a.from - b.from || a.to - b.to);
  const runs: Run[] = [];
  all.forEach((x, i) => {
    const prev = all[i - 1];
    if (prev && prev.to === x.from && !prev.alone && !x.alone && who(prev.authors) === who(x.authors)) runs.at(-1)!.ids.push(x.id);
    else runs.push({ ids: [x.id], authors: x.authors });
  });
  return runs;
}

function decorate(doc: PMNode, { marks, now }: Marked): DecorationSet {
  const { history, review } = marks;
  const byIndex = new Map(marks.units.map((u) => [u.index, u] as const));
  const removedAt = new Map(marks.removed.map((r) => [r.before, r] as const));
  const runs = runsOf(marks).filter((r) => r.ids.length > 1);
  const headOf = new Map(runs.map((r) => [r.ids[0], r] as const));
  const inRun = new Set(runs.flatMap((r) => r.ids));
  const decos: Decoration[] = [];
  const widget = { ignoreSelection: true, stopEvent: () => true };
  /** The line above the run that `id` starts, if it starts one. */
  const header = (id: string, pos: number): void => {
    const run = headOf.get(id);
    if (run) decos.push(Decoration.widget(pos, () => runHeader(run, review), { ...widget, side: -2, key: `run:${JSON.stringify([run.ids, run.authors.map((a) => a.name), !!review])}` }));
  };
  let count = 0;
  forEachChangeUnit(doc, (unit, index) => {
    count = index + 1;
    const node = unit.node as PMNode;
    const gone = removedAt.get(index);
    if (gone) {
      header(`r${index}`, unit.pos);
      decos.push(Decoration.widget(unit.pos, () => removedMarker(gone, review), { ...widget, side: -1, key: `removed:${index}:${gone.texts.join("\n")}` }));
    }
    const change = byIndex.get(index);
    if (!change) return;
    const id = `u${index}`;
    header(id, unit.pos);
    const classes = ["doc-change", `doc-change--${change.kind}`];
    if (change.churn) classes.push("doc-change--churn");
    decos.push(Decoration.node(unit.pos, unit.pos + node.nodeSize, { class: classes.join(" ") }));
    if (change.kind === "changed" && change.was !== null) decos.push(...wordMarks(change.was, node, unit.pos, id));
    // After the last word, inside its line: at the unit's own end a list item's chip would drop to a line of its own.
    const last = textRuns(node, unit.pos).at(-1);
    const end = last ? last.pos + last.len : startOfWords(node, unit.pos);
    const text = now.get(index) ?? "";
    // Drawn again when what it shows is not what it showed: Accept must be for the words on the panel.
    const key = `chip:${JSON.stringify([index, change.kind, change.edits, change.authors.map((a) => a.name), change.was, text, inRun.has(id)])}`;
    decos.push(Decoration.widget(end, () => chip(change, text, inRun.has(id), history, review), { ...widget, side: 1, key }));
  });
  const tail = marks.removed.find((r) => r.before >= count);
  if (tail) decos.push(Decoration.widget(doc.content.size, () => removedMarker(tail, review), { ...widget, side: 1, key: `removed:end:${tail.texts.join("\n")}` }));
  return DecorationSet.create(doc, decos);
}

/** The marks with what each marked unit says in `doc` now. */
function markedIn(doc: PMNode, marks: ChangeMarks): Marked {
  const marked = new Set(marks.units.map((u) => u.index));
  const now = new Map<number, string>();
  forEachChangeUnit(doc, (unit, index) => {
    if (marked.has(index)) now.set(index, unitText(unit.node));
  });
  return { marks, now };
}

export const DocInlineChanges = Extension.create({
  name: "docInlineChanges",
  addProseMirrorPlugins() {
    return [
      new Plugin<Marked | null>({
        key: marksKey,
        state: {
          init: () => null,
          apply(tr: Transaction, prev: Marked | null): Marked | null {
            const meta = tr.getMeta(marksKey) as ChangeMarks | null | undefined;
            if (meta === undefined) return prev;
            return meta && markedIn(tr.doc, meta);
          },
        },
        props: {
          decorations(state: EditorState) {
            const marked = marksKey.getState(state);
            if (!marked || marked.marks.units.length + marked.marks.removed.length === 0) return DecorationSet.empty;
            return decorate(state.doc, marked);
          },
        },
      }),
    ];
  },
});

/** Mark these changes in the text; null clears. */
export function setChangeMarks(editor: Editor, marks: ChangeMarks | null): void {
  editor.view.dispatch(editor.state.tr.setMeta(marksKey, marks));
}
