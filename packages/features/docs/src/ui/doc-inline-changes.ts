import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { relativeTime } from "@markbase/ui/relative-time";
import { diffTokens, forEachChangeUnit, unitText, type ChangeTouch, type EventActor, type RemovedRun, type UnitChange } from "@markbase/shared/docs";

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
// Neighboring changes by the same people share one chip at their first
// block: who, and how many. The chip opens the history of each change,
// version by version, so a line four versions rewrote shows once, net, with
// how it got there one click away, with Accept and Reject for each. That
// history is asked for when the chip opens, not before: most chips are never
// opened.

/** One changed block's history since the baseline, oldest first. */
export type LoadHistory = (index: number) => Promise<ChangeTouch[]>;

/** Accept or reject revisions, by id: `u<index>` for a unit, `r<index>` for the units removed before it. */
export type Review = (way: "accept" | "reject", ids: string[]) => Promise<void>;

export interface ChangeMarks {
  units: readonly UnitChange[];
  removed: readonly RemovedRun[];
  /** Where the chips get their history when opened. Without it they show what the reader saw alone. */
  history?: LoadHistory;
  /** Accept and reject from the marks. Without it, the marks only show. */
  review?: Review;
}

/** Accept and Reject for one revision. */
function reviewButtons(id: string, review: Review): HTMLElement {
  const row = el("div", "doc-change-review");
  for (const way of ["accept", "reject"] as const) {
    const button = el("button", `doc-change-review-${way}`, way === "accept" ? "Accept" : "Reject");
    button.type = "button";
    button.addEventListener("click", (e) => {
      e.preventDefault();
      for (const b of row.querySelectorAll("button")) b.disabled = true;
      void review(way, [id]).finally(() => {
        for (const b of row.querySelectorAll("button")) b.disabled = false;
      });
    });
    row.appendChild(button);
  }
  return row;
}

const marksKey = new PluginKey<ChangeMarks | null>("docInlineChanges");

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

/** A paragraph whose words mostly changed shows its bar alone, not a strike through every word. */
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

/** The words on a group's chip. */
export function chipLabel(group: readonly UnitChange[]): string {
  const authors = uniqueByName(group.flatMap((u) => u.authors));
  const edits = group.reduce((n, u) => n + u.edits, 0);
  if (group.length > 1) return `${namesOf(authors)} · ${group.length} changes`;
  const [u] = group;
  if (edits > 1) return `${namesOf(authors)} · ${edits} edits`;
  const what = u.kind === "added" ? "added" : u.kind === "format" ? "formatting" : "1 line changed";
  return `${namesOf(authors)} · ${what}`;
}

function uniqueByName(actors: readonly EventActor[]): EventActor[] {
  const seen = new Set<string>();
  return actors.filter((a) => (seen.has(a.name) ? false : (seen.add(a.name), true)));
}

/** The chip, with the history of each change in the group behind it, asked for the first time it opens. */
function chip(group: readonly UnitChange[], load?: LoadHistory, review?: Review): HTMLElement {
  const authors = uniqueByName(group.flatMap((u) => u.authors));
  const churn = group.some((u) => u.churn);
  const details = el("details", churn ? "doc-change-chip doc-change-chip--churn" : "doc-change-chip");
  details.contentEditable = "false";
  const summary = el("summary", "");
  summary.appendChild(avatars(authors));
  summary.appendChild(el("span", "", chipLabel(group)));
  details.appendChild(summary);
  const pop = el("div", "doc-change-pop");
  if (churn) pop.appendChild(el("p", "doc-change-pop-note", "Changed back and forth by several authors. Worth a look."));
  const lists: [number, HTMLElement][] = [];
  for (const u of group) {
    const list = el("ol", "doc-change-history");
    if (u.was !== null) {
      const row = el("li", "doc-change-history-row");
      row.appendChild(el("span", "doc-change-history-who", "Before"));
      row.appendChild(el("span", "doc-change-history-text doc-change-history-text--was", u.was));
      list.appendChild(row);
    }
    if (load) lists.push([u.index, list]);
    pop.appendChild(list);
    if (review) pop.appendChild(reviewButtons(`u${u.index}`, review));
  }
  details.appendChild(pop);
  let asked = false;
  details.addEventListener("toggle", () => {
    if (!details.open || asked || !load) return;
    asked = true;
    for (const [index, list] of lists) void showHistory(list, () => load(index));
  });
  return details;
}

/** The versions of one block under what the reader saw, once they come. */
async function showHistory(list: HTMLElement, load: () => Promise<ChangeTouch[]>): Promise<void> {
  const waiting = el("li", "doc-change-history-row doc-change-history-wait", "Loading…");
  list.appendChild(waiting);
  let touches: ChangeTouch[];
  try {
    touches = await load();
  } catch {
    waiting.textContent = "Couldn't load the history. Close and open to try again.";
    return;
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
}

/** The collapsed marker for lines that were there and are gone. */
function removedMarker(run: RemovedRun, review?: Review): HTMLElement {
  const details = el("details", "doc-change-removed");
  details.contentEditable = "false";
  const n = run.texts.length;
  details.appendChild(el("summary", "", `${n} ${n === 1 ? "line" : "lines"} removed by ${namesOf(run.authors)}`));
  const body = el("div", "doc-change-removed-body");
  for (const text of run.texts) body.appendChild(el("del", "", text || "(empty line)"));
  if (review) body.appendChild(reviewButtons(`r${run.before}`, review));
  details.appendChild(body);
  return details;
}

/** Where each piece of a unit's words is in the document, so an offset in its text becomes a position. */
function textRuns(node: PMNode, unitPos: number): { start: number; pos: number; len: number }[] {
  const runs: { start: number; pos: number; len: number }[] = [];
  let start = 0;
  node.descendants((child, pos) => {
    if (!child.isText) return;
    const len = child.textContent.length;
    runs.push({ start, pos: unitPos + 1 + pos, len });
    start += len;
  });
  return runs;
}

function posAt(runs: readonly { start: number; pos: number; len: number }[], offset: number, fallback: number): number {
  const run = runs.find((r) => offset <= r.start + r.len) ?? runs.at(-1);
  return run ? run.pos + Math.min(Math.max(offset - run.start, 0), run.len) : fallback;
}

/** The old words struck through and the new ones highlighted, inside one changed unit. */
function wordMarks(was: string, node: PMNode, unitPos: number, key: string): Decoration[] {
  const now = unitText(node);
  const segments = diffTokens(was, now);
  const gone = segments.filter((s) => s.removed).reduce((n, s) => n + s.value.length, 0);
  // Emptied, it shows what was there; rewritten, the bar alone says enough.
  if (now && was.length > 0 && gone / was.length > INLINE_LIMIT) return [];
  const runs = textRuns(node, unitPos);
  const out: Decoration[] = [];
  let offset = 0;
  segments.forEach((s, i) => {
    if (s.removed) {
      const del = el("del", "doc-change-del", s.value);
      del.contentEditable = "false";
      out.push(Decoration.widget(posAt(runs, offset, unitPos + 1), del, { side: -1, key: `${key}:del:${i}:${s.value}`, ignoreSelection: true }));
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

/** Changes next to each other, by the same people, share one chip. */
export function groupsOf(units: readonly UnitChange[]): UnitChange[][] {
  const groups: UnitChange[][] = [];
  const who = (u: UnitChange) => u.authors.map((a) => a.name).join("\n");
  for (const u of [...units].sort((a, b) => a.index - b.index)) {
    const last = groups.at(-1);
    const prev = last?.at(-1);
    if (last && prev && prev.index === u.index - 1 && who(prev) === who(u) && !u.churn && !prev.churn) last.push(u);
    else groups.push([u]);
  }
  return groups;
}

function decorate(doc: PMNode, marks: ChangeMarks): DecorationSet {
  const byIndex = new Map(marks.units.map((u) => [u.index, u] as const));
  const firstOf = new Map(groupsOf(marks.units).map((g) => [g[0].index, g] as const));
  const removedAt = new Map(marks.removed.map((r) => [r.before, r] as const));
  const decos: Decoration[] = [];
  let count = 0;
  forEachChangeUnit(doc, (unit, index) => {
    count = index + 1;
    const node = unit.node as PMNode;
    const run = removedAt.get(index);
    if (run) decos.push(Decoration.widget(unit.pos, () => removedMarker(run, marks.review), { side: -1, key: `removed:${index}:${run.texts.join("\n")}`, ignoreSelection: true, stopEvent: () => true }));
    const change = byIndex.get(index);
    if (!change) return;
    const classes = ["doc-change", `doc-change--${change.kind}`];
    if (change.churn) classes.push("doc-change--churn");
    decos.push(Decoration.node(unit.pos, unit.pos + node.nodeSize, { class: classes.join(" ") }));
    if (change.kind === "changed" && change.was !== null) decos.push(...wordMarks(change.was, node, unit.pos, `u${index}`));
    const group = firstOf.get(index);
    if (group) {
      // After the last word, inside its line: at the unit's own end a list item's chip would drop to a line of its own.
      const last = textRuns(node, unit.pos).at(-1);
      const end = last ? last.pos + last.len : unit.pos + node.nodeSize - 1;
      const key = `chip:${index}:${JSON.stringify(group.map((g) => [g.index, g.edits, g.authors.map((a) => a.name)]))}`;
      decos.push(Decoration.widget(end, () => chip(group, marks.history, marks.review), { side: 1, key, ignoreSelection: true, stopEvent: () => true }));
    }
  });
  const tail = marks.removed.find((r) => r.before >= count);
  if (tail) decos.push(Decoration.widget(doc.content.size, () => removedMarker(tail, marks.review), { side: 1, key: `removed:end:${tail.texts.join("\n")}`, ignoreSelection: true, stopEvent: () => true }));
  return DecorationSet.create(doc, decos);
}

export const DocInlineChanges = Extension.create({
  name: "docInlineChanges",
  addProseMirrorPlugins() {
    return [
      new Plugin<ChangeMarks | null>({
        key: marksKey,
        state: {
          init: () => null,
          apply(tr: Transaction, prev: ChangeMarks | null): ChangeMarks | null {
            const meta = tr.getMeta(marksKey) as ChangeMarks | null | undefined;
            return meta === undefined ? prev : meta;
          },
        },
        props: {
          decorations(state: EditorState) {
            const marks = marksKey.getState(state);
            if (!marks || (marks.units.length === 0 && marks.removed.length === 0)) return DecorationSet.empty;
            return decorate(state.doc, marks);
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
