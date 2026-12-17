import { diffArrays } from "diff";
import { markdownToDoc } from "./markdown";
import { forEachChangeUnit, versionActor, type ChangeUnit, type EventActor, type Timeline, type TimelineVersion } from "./doc-events";

// What changed in a document since a reader's baseline, unit by unit (a
// top-level block, or one item of a top-level list, as forEachChangeUnit
// counts them), and who changed it. The editor marks these in the text.
//
// The diff is NET: each unit is compared with what the baseline said, never
// with the version just before, so a line four versions rewrote shows once,
// as "what you saw" struck through and "what it says now". The versions in
// between are its history, kept for the popover. A unit that was edited and
// then put back as it was is no change at all.

/** One version's hand on a unit. */
export interface ChangeTouch {
  version: number;
  at: string;
  actor: EventActor;
  /** The unit's text after this version. */
  text: string;
}

export type UnitChangeKind = "added" | "changed" | "format";

export interface UnitChange {
  /** The unit's index in the current text, as forEachChangeUnit counts. */
  index: number;
  /** added: not in the baseline; changed: its words differ; format: same words, other marks or block type. */
  kind: UnitChangeKind;
  /** The unit's text at the baseline; null when it is new. */
  was: string | null;
  /** Who changed it, in the order they first did. */
  authors: EventActor[];
  /** How many versions changed it since the baseline. Their texts come with lineHistory, when asked. */
  edits: number;
  /** Several authors changed it back and forth: worth a look. */
  churn: boolean;
}

/** Units the baseline had that are gone now, shown as one collapsed marker. */
export interface RemovedRun {
  /** The index of the unit it sat before in the current text; the number of units when at the end. */
  before: number;
  /** The text of each removed unit, as the baseline had it. */
  texts: string[];
  authors: EventActor[];
  at: string;
}

export type InlineChangesMode =
  /** Nothing to mark. */
  | "none"
  /** Mark the changes in the text. */
  | "inline"
  /** No baseline: the reader never saw it. A banner, not every line marked. */
  | "new"
  /** Most of it changed: a banner, with the marks one click away. */
  | "rewrite";

/**
 * What the baseline is, for the reader: the version they asked from (their
 * last visit), the last check, or, when they have neither, the last version
 * a person wrote without an agent, so what agents did since is marked.
 */
export type ChangesFrom = { kind: "visit" } | { kind: "check"; name: string } | { kind: "person"; name: string } | { kind: "mine" };

export interface InlineChanges {
  mode: InlineChangesMode;
  /** The baseline version; null when there is none. */
  since: number | null;
  /** What the baseline is; null when there is none. */
  from: ChangesFrom | null;
  /** The latest version, what "mark as seen" records. */
  latest: number | null;
  /** Who made the document, and when. */
  created: { actor: EventActor; at: string } | null;
  units: UnitChange[];
  removed: RemovedRun[];
  /** How many units the current text has. */
  total: number;
}

/** The timeline endpoint's answer: the timeline, and the changes since the reader's baseline. */
export interface TimelineWithChanges extends Timeline {
  changes: InlineChanges;
}

/** A unit's words: the text of its text nodes, in order, with nothing between. The editor maps offsets in this to positions. */
export function unitText(node: ChangeUnit["node"]): string {
  let out = "";
  node.descendants?.((child) => {
    if (child.isText) out += child.text ?? "";
  });
  return out;
}

interface Unit {
  key: string;
  text: string;
}

// A version's text never changes, so its units are worked out once: every
// timeline answer reads the same past versions again, and parsing them is most
// of its work. The oldest are let go past a bound, to keep memory flat.
const UNITS_KEPT = 512;
const unitsCache = new Map<string, Unit[]>();

function unitsOf(markdown: string): Unit[] {
  const kept = unitsCache.get(markdown);
  if (kept) {
    // Used again: to the back of the line, so the oldest unused go first.
    unitsCache.delete(markdown);
    unitsCache.set(markdown, kept);
    return kept;
  }
  const out: Unit[] = [];
  forEachChangeUnit(markdownToDoc(markdown), (unit) => out.push({ key: JSON.stringify(unit.node.toJSON()), text: unitText(unit.node) }));
  unitsCache.set(markdown, out);
  if (unitsCache.size > UNITS_KEPT) unitsCache.delete(unitsCache.keys().next().value!);
  return out;
}

interface Tracked extends Unit {
  wasKey: string | null;
  was: string | null;
  touches: ChangeTouch[];
}

interface Removal {
  text: string;
  actor: EventActor;
  at: string;
}

/** Share of units changed above which the text reads as rewritten, for a document of at least REWRITE_MIN units. */
const REWRITE_SHARE = 0.5;
const REWRITE_MIN = 4;
/** Edits by two or more authors, this many in all, read as back and forth. */
const CHURN_EDITS = 3;

function uniqueActors(actors: readonly EventActor[]): EventActor[] {
  const seen = new Set<string>();
  return actors.filter((a) => (seen.has(a.name) ? false : (seen.add(a.name), true)));
}

/**
 * The changes from version `since` to `markdown`, worked out version by
 * version so each change knows who made it. `since` null: the reader has no
 * baseline, and the document is new to them.
 */
/** The last version a person wrote alone, no agent's hand in it; null when agents wrote every one. */
export function lastPersonVersion(versions: readonly TimelineVersion[]): TimelineVersion | null {
  for (let i = versions.length - 1; i >= 0; i--) if (!versions[i].agents?.length) return versions[i];
  return null;
}

/**
 * The baseline to work the changes out from. `asked`: a version the reader
 * names (their last visit), "check" for the last check only, or null for the
 * best there is: the last check, else the last version a person wrote.
 */
export function baselineOf(input: {
  asked: number | "check" | null;
  check: { version: number; name: string } | null;
  versions: readonly TimelineVersion[];
}): { since: number | null; from: ChangesFrom | null } {
  const { asked, check, versions } = input;
  if (typeof asked === "number") return { since: asked, from: { kind: "visit" } };
  if (check) return { since: check.version, from: { kind: "check", name: check.name } };
  if (asked === "check") return { since: null, from: null };
  const person = lastPersonVersion(versions);
  return person ? { since: person.index, from: { kind: "person", name: versionActor(person).name } } : { since: null, from: null };
}

type ChangesInput = { versions: readonly TimelineVersion[]; since: number | null; from?: ChangesFrom | null; markdown: string };

/** What changed in each unit since `since`, and who changed it. A unit's history is left out: lineHistory gives it. */
export function inlineChanges(input: ChangesInput): InlineChanges {
  return tracked(input).changes;
}

/** One unit's history since `since`, oldest first, for the popover that asks for it. Null: that unit has no changes. */
export function lineHistory(input: ChangesInput, index: number): { was: string | null; history: ChangeTouch[] } | null {
  const { changes, touches } = tracked(input);
  const unit = changes.units.find((u) => u.index === index);
  return unit ? { was: unit.was, history: touches.get(index)! } : null;
}

function tracked(input: ChangesInput): { changes: InlineChanges; touches: Map<number, ChangeTouch[]> } {
  const { versions, since, markdown } = input;
  const from = input.from ?? null;
  const first = versions[0];
  const created = first ? { actor: versionActor(first), at: new Date(first.at).toISOString() } : null;
  const latest = versions.at(-1)?.index ?? null;
  const current = unitsOf(markdown);
  const empty: InlineChanges = { mode: "none", since, from, latest, created, units: [], removed: [], total: current.length };
  const touches = new Map<number, ChangeTouch[]>();
  if (since === null) return { changes: { ...empty, mode: versions.length ? "new" : "none" }, touches };
  const baseline = versions.find((v) => v.index === since);
  if (!baseline) return { changes: empty, touches };

  let state: Tracked[] = unitsOf(baseline.content).map((u) => ({ ...u, wasKey: u.key, was: u.text, touches: [] }));
  // Removals, anchored to the unit they sat before (by object), or the end.
  let anchored = new Map<Tracked | null, Removal[]>();

  const steps = versions
    .filter((v) => v.index > since)
    .map((v) => ({ version: v.index, at: new Date(v.at).toISOString(), actor: versionActor(v), content: v.content }));
  const last = steps.at(-1);
  if ((last?.content ?? baseline.content) !== markdown) {
    // Text not yet in the history (typed a moment ago): nobody to credit but whoever wrote last.
    steps.push({ version: (last?.version ?? since) + 1, at: new Date().toISOString(), actor: last?.actor ?? versionActor(baseline), content: markdown });
  }

  for (const step of steps) {
    const next = unitsOf(step.content);
    const out: Tracked[] = [];
    const nextAnchored = new Map<Tracked | null, Removal[]>();
    let pending: Removal[] = [];
    const place = (unit: Tracked): void => {
      if (pending.length) nextAnchored.set(unit, [...(nextAnchored.get(unit) ?? []), ...pending]);
      pending = [];
      out.push(unit);
    };
    const touch = (u: Unit): ChangeTouch => ({ version: step.version, at: step.at, actor: step.actor, text: u.text });

    const parts = diffArrays(state.map((u) => u.key), next.map((u) => u.key));
    let si = 0;
    let ni = 0;
    for (let p = 0; p < parts.length; p++) {
      const part = parts[p];
      if (!part.added && !part.removed) {
        for (let k = 0; k < part.value.length; k++) {
          const u = state[si++];
          pending.push(...(anchored.get(u) ?? []));
          place(u);
          ni++;
        }
        continue;
      }
      // A hunk: removed units then added ones (either may be empty), paired in order.
      const rem: Tracked[] = [];
      const add: Unit[] = [];
      while (p < parts.length && (parts[p].added || parts[p].removed)) {
        if (parts[p].removed) for (let k = 0; k < parts[p].value.length; k++) rem.push(state[si++]);
        else for (let k = 0; k < parts[p].value.length; k++) add.push(next[ni++]);
        p++;
      }
      p--;
      const paired = Math.min(rem.length, add.length);
      for (let k = 0; k < rem.length; k++) {
        const old = rem[k];
        pending.push(...(anchored.get(old) ?? []));
        if (k < paired) place({ ...old, key: add[k].key, text: add[k].text, touches: [...old.touches, touch(add[k])] });
        // Gone: a baseline unit is a removal to show; one added since was never seen, so is nothing.
        else if (old.was !== null) pending.push({ text: old.was, actor: step.actor, at: step.at });
      }
      for (let k = paired; k < add.length; k++) place({ ...add[k], wasKey: null, was: null, touches: [touch(add[k])] });
    }
    pending.push(...(anchored.get(null) ?? []));
    if (pending.length) nextAnchored.set(null, pending);
    state = out;
    anchored = nextAnchored;
  }

  const units: UnitChange[] = [];
  state.forEach((u, index) => {
    let kind: UnitChangeKind | null;
    if (u.was === null) kind = "added";
    else if (u.was !== u.text) kind = "changed";
    else kind = u.wasKey === u.key ? null : "format";
    if (!kind || u.touches.length === 0) return;
    const authors = uniqueActors(u.touches.map((t) => t.actor));
    touches.set(index, u.touches);
    units.push({ index, kind, was: u.was, authors, edits: u.touches.length, churn: authors.length >= 2 && u.touches.length >= CHURN_EDITS });
  });

  const removed: RemovedRun[] = [];
  for (const [unit, list] of anchored) {
    removed.push({
      before: unit === null ? state.length : state.indexOf(unit),
      texts: list.map((r) => r.text),
      authors: uniqueActors(list.map((r) => r.actor)),
      at: list.reduce((a, r) => (r.at > a ? r.at : a), list[0].at),
    });
  }
  removed.sort((a, b) => a.before - b.before);

  const touched = units.filter((u) => u.kind !== "format").length + removed.reduce((n, r) => n + r.texts.length, 0);
  let mode: InlineChangesMode = units.length + removed.length ? "inline" : "none";
  if (current.length >= REWRITE_MIN && touched / Math.max(current.length, 1) > REWRITE_SHARE) mode = "rewrite";
  return { changes: { mode, since, from, latest, created, units, removed, total: current.length }, touches };
}

/** Whether every author is the reader themselves, typing: their own changes are not news to them. */
function onlyViewer(authors: readonly EventActor[], viewer: string): boolean {
  return authors.length > 0 && authors.every((a) => !a.agent && a.name === viewer);
}

/** A name as the reader should see it: "you" when it is theirs. */
export function nameFor(name: string, viewer: string | null | undefined): string {
  return name === viewer ? "you" : name;
}

/** The changes as `viewer` should see them: without the ones only they made, and their own last edit called theirs. Their agents' changes stay. */
export function changesFor(changes: InlineChanges, viewer: string | null | undefined): InlineChanges {
  if (!viewer) return changes;
  const units = changes.units.filter((u) => !onlyViewer(u.authors, viewer));
  const removed = changes.removed.filter((r) => !onlyViewer(r.authors, viewer));
  const mode = changes.mode === "inline" || changes.mode === "rewrite" ? (units.length + removed.length ? changes.mode : "none") : changes.mode;
  const from: ChangesFrom | null =
    changes.from?.kind === "person" && changes.from.name === viewer ? { kind: "mine" }
    : changes.from?.kind === "check" ? { kind: "check", name: nameFor(changes.from.name, viewer) }
    : changes.from;
  return { ...changes, mode, from, units, removed };
}

/** Who changed what, for the bar above the text: each author with how many units they touched, most first. */
export function changeAuthors(changes: Pick<InlineChanges, "units" | "removed">): { actor: EventActor; count: number }[] {
  const counts = new Map<string, { actor: EventActor; count: number }>();
  const add = (a: EventActor, n: number): void => {
    const c = counts.get(a.name);
    if (c) c.count += n;
    else counts.set(a.name, { actor: a, count: n });
  };
  for (const u of changes.units) for (const a of u.authors) add(a, 1);
  for (const r of changes.removed) for (const a of r.authors) add(a, r.texts.length);
  return [...counts.values()].sort((a, b) => b.count - a.count || a.actor.name.localeCompare(b.actor.name));
}
