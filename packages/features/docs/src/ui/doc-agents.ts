import { Extension, type Editor } from "@tiptap/core";
import { Node as ModelNode, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type * as Y from "yjs";
import { docSchema, quoteAsRead, quoteRangeIn, teamOf, type AgentHere } from "@markbase/shared/docs";
import { carry, changesBetween, placesOf, watchEdits, type Place } from "./agent-edits";
import { tagSpot, type Box, type TagSpot } from "./agent-tag";
import { authorColor } from "./doc-inline-changes";

// Agents at work, drawn over the text and never written into it:
//
//   a cursor   with the agent's name, where it is. It glides to the passage
//              it is about to change, and says "thinking" or "writing" only
//              while that is known (agent-activity.ts)
//   ink        what it wrote, in its color, which fades after a few seconds
//   typing     an edit arrives whole. Its words are shown one after another
//              over a second or two, so the eye can follow them. The document
//              has all of them from the start, and so does whoever types here.
//   a draft    text an agent sends while it is still writing it, in gray until
//              the edit itself arrives

/** The pace of typing, and the least and most an edit may take. */
const MS_A_CHAR = 22;
const TYPING_MS = { least: 300, most: 2_600 };
/** How long ink stays after the last word. The CSS fades it over the same time. */
const INK_MS = 5_000;
/** An edit longer than this, a file written over, say, is simply there. */
const TYPED_UP_TO = 4_000;
/** With more agents than this on a page, only those doing something have their name on their cursor. */
const NAMED = 8;
/** How far around a cursor, in letters, its name could cover any: more than a line each way. */
const NEARBY = 400;
/** What sits between the lines, over or under one: a run's line with Accept all, the lines removed. */
const BETWEEN = ".doc-change-run, .doc-change-removed";
/** How often the typing moves on. */
const FRAME_MS = 32;

interface Writing extends Place {
  chars: number;
  /** Letters the reader saw already, in the draft. */
  seen: number;
  startAt: number;
  endAt: number;
}

interface AgentsState {
  agents: readonly AgentHere[];
  writings: readonly Writing[];
  /** Where each agent is, by name. */
  spots: ReadonlyMap<string, number>;
  now: number;
}

type Meta = { now: number; agents?: readonly AgentHere[]; places?: readonly Place[]; still?: boolean };

const agentsKey = new PluginKey<AgentsState>("docAgents");

const lengthOf = (doc: PMNode, from: number, to: number): number => doc.textBetween(from, to).length;

/** Where the first `count` letters after `from` end. */
function afterLetters(doc: PMNode, { from, to }: Place, count: number): number {
  let left = count;
  let at = from;
  doc.nodesBetween(from, to, (node, pos) => {
    if (left <= 0 || !node.isText) return left > 0;
    const start = Math.max(pos, from);
    const text = node.text!.slice(start - pos, Math.min(node.nodeSize, to - pos));
    let take = Math.min(left, text.length);
    if (/[\ud800-\udbff]/.test(text[take - 1] ?? "")) take++;
    left -= take;
    at = start + take;
    return false;
  });
  return left > 0 ? to : at;
}

/** How far a writing has got at `now`: the position its cursor is at. */
function reached(doc: PMNode, w: Writing, now: number): number {
  if (now >= w.endAt) return w.to;
  if (now < w.startAt) return w.from;
  const part = (now - w.startAt) / (w.endAt - w.startAt);
  return afterLetters(doc, w, Math.max(1, Math.ceil(w.seen + part * (w.chars - w.seen))));
}

/** What one agent wrote, passage by passage, each typed when the one before it is there. */
function writingsOf(doc: PMNode, places: readonly Place[], draft: number, now: number, still: boolean): Writing[] {
  const chars = places.map((p) => lengthOf(doc, p.from, p.to));
  const all = chars.reduce((n, c) => n + c, 0);
  const left = Math.max(all - draft, 0);
  const lasts = still || left === 0 || all > TYPED_UP_TO ? 0 : Math.min(Math.max(left * MS_A_CHAR, TYPING_MS.least), TYPING_MS.most);
  let at = now;
  let unseen = draft;
  return places.map((p, i): Writing => {
    const seen = Math.min(unseen, chars[i]);
    unseen -= seen;
    const startAt = at;
    at += left === 0 ? 0 : (lasts * (chars[i] - seen)) / left;
    return { ...p, chars: chars[i], seen, startAt, endAt: at };
  });
}

function next(prev: AgentsState, meta: Meta | undefined, doc: PMNode, before: PMNode): AgentsState {
  let { agents, writings, spots } = prev;
  if (doc !== before) {
    // The editor puts a whole new document in for an edit from elsewhere, which a step map cannot see through.
    const changes = changesBetween(before, doc);
    writings = writings.map((w) => ({ ...w, from: carry(w.from, changes), to: carry(w.to, changes) }));
    spots = new Map([...spots].map(([who, pos]) => [who, carry(pos, changes)]));
  }
  if (!meta) return doc === before ? prev : { ...prev, writings, spots };
  const now = meta.now;
  writings = writings.filter((w) => now < w.endAt + INK_MS);
  if (meta.places) {
    const placed = [...new Set(meta.places.map((p) => p.who))].flatMap((who) => {
      const own = meta.places!.filter((p) => p.who === who);
      const draft = prev.agents.find((a) => a.name === who)?.draft?.length ?? 0;
      return writingsOf(doc, own, draft, now, !!meta.still);
    });
    // An agent has one pair of hands: what it was still typing is there.
    writings = [...writings.map((w) => (placed.some((p) => p.who === w.who) ? { ...w, endAt: Math.min(w.endAt, now) } : w)), ...placed];
    spots = new Map([...spots, ...placed.map((p) => [p.who, p.to] as const)]);
    // Its draft is the text now.
    agents = agents.map((a) => (placed.some((p) => p.who === a.name) ? { ...a, doing: null, quote: null, draft: null } : a));
  }
  if (meta.agents) {
    const known = new Map(agents.map((a) => [a.name, a.quote]));
    const moved = new Map(spots);
    for (const a of meta.agents) {
      if (!a.quote || known.get(a.name) === a.quote) continue;
      const at = quoteRangeIn(doc, quoteAsRead(a.quote));
      if (at) moved.set(a.name, at.to);
    }
    agents = meta.agents;
    spots = moved;
  }
  return { agents, writings, spots, now };
}

/** The draft as it follows its passage: an agent repeats the passage first when it adds to it. */
export function draftOf(a: AgentHere): string {
  if (!a.draft) return "";
  return a.quote && a.draft.startsWith(a.quote) ? a.draft.slice(a.quote.length) : a.draft;
}

function decorate(doc: PMNode, s: AgentsState): DecorationSet {
  const decos: Decoration[] = [];
  for (const w of s.writings) {
    const at = reached(doc, w, s.now);
    const ink = `--agent: ${authorColor(w.who)}`;
    const drying = s.now >= w.endAt;
    if (at > w.from) decos.push(Decoration.inline(w.from, at, { class: drying ? "doc-agent-ink doc-agent-ink--drying" : "doc-agent-ink", style: ink }));
    if (at >= w.to) continue;
    decos.push(Decoration.inline(at, w.to, { class: "doc-agent-unwritten" }));
    // The chip at the end of the line waits for the last word, its place kept (tiptap.css).
    doc.nodesBetween(w.from, w.to, (node, pos) => {
      if (node.isTextblock || node.type.name.endsWith("Item")) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: "doc-agent-typing" }));
    });
    // A bullet, a row or a paragraph the typing has not come to is not there yet either.
    doc.nodesBetween(at, w.to, (node, pos) => {
      if (node.isInline) return false;
      const end = pos + node.nodeSize;
      if (pos < at || (end > w.to && lengthOf(doc, w.to, end) > 0)) return true;
      decos.push(Decoration.node(pos, end, { class: "doc-agent-unwritten" }));
      return false;
    });
  }
  for (const a of s.agents) {
    const pos = s.spots.get(a.name);
    const text = draftOf(a);
    if (!text || pos === undefined) continue;
    const draw = (): HTMLElement => {
      const span = document.createElement("span");
      span.className = "doc-agent-draft";
      span.contentEditable = "false";
      span.dataset.agent = a.name;
      span.style.setProperty("--agent", authorColor(a.name));
      span.textContent = text;
      return span;
    };
    decos.push(Decoration.widget(pos, draw, { side: 1, key: `draft:${a.name}:${text.length}`, ignoreSelection: true }));
  }
  return DecorationSet.create(doc, decos);
}

/** The cursors: a layer over the text, so that one can glide from line to line. */
class Cursors {
  private readonly layer = document.createElement("div");
  private readonly drawn = new Map<string, HTMLElement>();
  private readonly tags = new Map<string, TagSpot>();
  private readonly resized: ResizeObserver | null;
  private frame: ReturnType<typeof setTimeout> | undefined;
  /** When that frame comes. */
  private frameAt = Infinity;

  constructor(private readonly view: EditorView) {
    this.layer.className = "doc-agent-cursors";
    this.layer.setAttribute("aria-hidden", "true");
    view.dom.parentElement?.appendChild(this.layer);
    this.resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => this.draw());
    this.resized?.observe(view.dom);
  }

  update(): void {
    // The editor is made before it is put in the page.
    const parent = this.view.dom.parentElement;
    if (parent && this.layer.parentElement !== parent) parent.appendChild(this.layer);
    this.draw();
    this.keepGoing();
  }

  destroy(): void {
    clearTimeout(this.frame);
    this.resized?.disconnect();
    this.layer.remove();
  }

  /** Ask for the next frame while something is being typed, or once when the next ink is dry. */
  private keepGoing(): void {
    const s = agentsKey.getState(this.view.state);
    if (!s || s.writings.length === 0) return;
    const typing = s.writings.some((w) => s.now < w.endAt);
    const wait = typing ? FRAME_MS : Math.max(FRAME_MS, Math.min(...s.writings.map((w) => w.endAt + INK_MS)) - Date.now());
    // One that waits for ink to dry is too late for an edit that came since.
    if (this.frameAt <= Date.now() + wait) return;
    clearTimeout(this.frame);
    this.frameAt = Date.now() + wait;
    this.frame = setTimeout(() => {
      this.frameAt = Infinity;
      if (!this.view.isDestroyed) this.view.dispatch(this.view.state.tr.setMeta(agentsKey, { now: Date.now() } satisfies Meta));
    }, wait);
  }

  private draw(): void {
    const { view } = this;
    const s = agentsKey.getState(view.state);
    if (!s) return;
    const origin = this.layer.getBoundingClientRect();
    const seen = new Set<string>();
    for (const a of s.agents) {
      const writing = s.writings.find((w) => w.who === a.name && s.now < w.endAt);
      const pos = writing ? reached(view.state.doc, writing, s.now) : s.spots.get(a.name);
      if (pos === undefined) continue;
      const box = this.boxAt(a, Math.min(pos, view.state.doc.content.size));
      if (!box) {
        // On a character that is not drawn (a link's source): it stays where it was.
        if (this.drawn.has(a.name)) seen.add(a.name);
        continue;
      }
      seen.add(a.name);
      const node = this.drawn.get(a.name) ?? this.make(a.name);
      node.style.transform = `translate(${box.x - origin.left}px, ${box.y - origin.top}px)`;
      node.style.height = `${box.height}px`;
      node.classList.toggle("doc-agent-cursor--typing", !!writing || !!a.draft);
      node.classList.toggle("doc-agent-cursor--quiet", !writing && a.doing === null);
      node.classList.toggle("doc-agent-cursor--unnamed", s.agents.length > NAMED && !writing && a.doing === null);
      node.dataset.doing = a.doing ?? "";
      const label = a.doing ? `${a.name} · ${a.doing}` : a.name;
      const flag = node.firstElementChild as HTMLElement;
      if (flag.textContent !== label) flag.textContent = label;
      const caret = { left: box.x, right: box.x + 2, top: box.y, bottom: box.y + box.height };
      const tag = tagSpot(caret, { width: flag.offsetWidth, height: flag.offsetHeight }, origin, this.wordsNear(pos), writing && this.tags.get(a.name));
      if (tag) this.tags.set(a.name, tag.spot);
      else this.tags.delete(a.name);
      node.dataset.tag = tag?.spot ?? "none";
      if (tag) {
        flag.style.left = `${tag.left - box.x}px`;
        flag.style.top = `${tag.top - box.y}px`;
      }
    }
    for (const [name, node] of this.drawn) {
      if (seen.has(name)) continue;
      node.remove();
      this.drawn.delete(name);
      this.tags.delete(name);
    }
  }

  /** Where there are words, or buttons, around `pos`: what a name there must not cover. */
  private wordsNear(pos: number): Box[] {
    const { view } = this;
    const { doc } = view.state;
    const boxes: Box[] = [];
    const start = Math.max(0, pos - NEARBY);
    const stop = Math.min(doc.content.size, pos + NEARBY);
    doc.nodesBetween(start, stop, (node, at) => {
      if (!node.isTextblock) return true;
      const block = view.nodeDOM(at);
      if (!(block instanceof HTMLElement)) return false;
      const range = document.createRange();
      const from = view.domAtPos(Math.max(at + 1, start));
      const to = view.domAtPos(Math.min(at + 1 + node.content.size, stop));
      range.setStart(from.node, from.offset);
      range.setEnd(to.node, to.offset);
      // Its chip is not seen while an agent types in it.
      const chip = block.querySelector(".doc-change-chip");
      if (chip && block.closest(".doc-agent-typing")) {
        if (range.comparePoint(chip, 0) === 0) range.setEndBefore(chip);
      } else if (chip) boxes.push(chip.getBoundingClientRect());
      boxes.push(...range.getClientRects());
      const line = block.closest("li") ?? block;
      for (const beside of [line.previousElementSibling, line.nextElementSibling]) {
        if (beside?.matches(BETWEEN)) for (const part of beside.children) boxes.push(part.getBoundingClientRect());
      }
      return false;
    });
    return boxes;
  }

  private boxAt(a: AgentHere, pos: number): { x: number; y: number; height: number } | null {
    if (a.draft) {
      const draft = [...this.view.dom.querySelectorAll<HTMLElement>(".doc-agent-draft")].find((el) => el.dataset.agent === a.name);
      const end = draft && [...draft.getClientRects()].at(-1);
      if (end) return { x: end.right, y: end.top, height: end.height };
    }
    try {
      const at = this.view.coordsAtPos(pos, -1);
      const height = at.bottom - at.top;
      return height > 0 ? { x: at.left, y: at.top, height } : null;
    } catch {
      return null; // not drawn yet
    }
  }

  private make(name: string): HTMLElement {
    const node = document.createElement("div");
    node.className = "doc-agent-cursor";
    node.style.setProperty("--agent", authorColor(name));
    const flag = document.createElement("span");
    flag.className = "doc-agent-flag";
    node.appendChild(flag);
    this.layer.appendChild(node);
    this.drawn.set(name, node);
    return node;
  }
}

export const DocAgents = Extension.create({
  name: "docAgents",
  addProseMirrorPlugins() {
    return [
      new Plugin<AgentsState>({
        key: agentsKey,
        state: {
          init: () => ({ agents: [], writings: [], spots: new Map(), now: 0 }),
          apply: (tr, prev) => next(prev, tr.getMeta(agentsKey) as Meta | undefined, tr.doc, tr.before),
        },
        props: {
          decorations(state) {
            const s = agentsKey.getState(state);
            return s && (s.writings.length > 0 || s.agents.some((a) => a.draft)) ? decorate(state.doc, s) : DecorationSet.empty;
          },
        },
        view: (view) => new Cursors(view),
      }),
    ];
  },
});

/** Whether an agent's typing, as it is shown, has yet to reach the end of this passage. */
export function beingTyped(state: EditorState, from: number, to: number): boolean {
  const s = agentsKey.getState(state);
  return !!s?.writings.some((w) => w.from < to && w.to > from && reached(state.doc, w, s.now) < Math.min(to, w.to));
}

/** Show these agents on the page. */
export function setAgentsHere(editor: Editor, agents: readonly AgentHere[]): void {
  editor.view.dispatch(editor.state.tr.setMeta(agentsKey, { now: Date.now(), agents } satisfies Meta));
}

/** Show agents' edits as they come into `doc`, which `editor` is bound to. Returns the way to stop. */
export function showAgentEdits(editor: Editor, doc: Y.Doc): () => void {
  return watchEdits(doc, (edits, live) => {
    if (!live || !edits.some((e) => e.byAgent)) return;
    const places = placesOf(edits, ModelNode.fromJSON(docSchema, editor.getJSON()));
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    editor.view.dispatch(editor.state.tr.setMeta(agentsKey, { now: Date.now(), places, still } satisfies Meta));
  });
}

/** How near the window's top and bottom a cursor may be and still count as seen: there are bars there. */
const EDGE = { top: 100, bottom: 40 };

/** Bring an agent's cursor into view. False when it has none on this page. `ifHidden`: only when it is not seen already. */
export function scrollToAgent(editor: Editor, name: string, ifHidden = false): boolean {
  const pos = agentsKey.getState(editor.state)?.spots.get(name);
  if (pos === undefined) return false;
  const { node } = editor.view.domAtPos(Math.min(pos, editor.state.doc.content.size));
  const at = node instanceof HTMLElement ? node : node.parentElement;
  if (ifHidden && at) {
    const { top, bottom } = at.getBoundingClientRect();
    if (top >= EDGE.top && bottom <= window.innerHeight - EDGE.bottom) return true;
  }
  at?.scrollIntoView({ behavior: "smooth", block: "center" });
  return true;
}

/** The mark an agent goes by where there is no room for its name: its team's sign, or its initial. */
export function agentMark(name: string): string {
  return teamOf(name) ?? (Array.from(name.replace(/^.*'s /, ""))[0] ?? "?").toUpperCase();
}
