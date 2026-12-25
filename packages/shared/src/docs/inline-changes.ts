import { diffArrays } from "diff";
import { asSeen } from "./inline-nesting";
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
  /** Mark the changes in the text, however much of it they are: each one is waiting to be accepted or rejected. */
  | "inline"
  /** No baseline: the reader never saw it. A banner, not every line marked. */
  | "new";

/**
 * What the changes are counted from: what is not accepted yet (track changes,
 * the default), a version the reader asked from, or the last check.
 */
export type ChangesFrom = { kind: "review" } | { kind: "visit" } | { kind: "check"; name: string };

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
  /** Track changes, for those who can edit: whether it is on, and the text the revisions' ids are good for. */
  review?: { tracking: boolean; base: string };
}

/** One text node of a unit: where its words start in the unit's text, and where the node sits inside the unit. */
export interface TextRun {
  start: number;
  pos: number;
  len: number;
}

/**
 * A unit's words, and where each piece of them sits, so the editor can turn an
 * offset in the text into a position. The lines inside a unit (a nested list's
 * items, a hard break) are kept apart by a newline, which is in the text and
 * in no run: joined with nothing, one item's last word ran into the next one's
 * first.
 */
export function unitWords(node: ChangeUnit["node"]): { text: string; runs: TextRun[] } {
  let text = "";
  let apart = false;
  const runs: TextRun[] = [];
  node.descendants?.((child, pos) => {
    if (child.isTextblock || child.type?.name === "hardBreak") apart = true;
    if (!child.isText || !child.text) return;
    if (apart && text) text += "\n";
    apart = false;
    runs.push({ start: text.length, pos, len: child.text.length });
    text += child.text;
  });
  return { text, runs };
}

/** A unit's words alone. */
export function unitText(node: ChangeUnit["node"]): string {
  return unitWords(node).text;
}

export interface Unit {
  key: string;
  text: string;
}

// A version's text never changes, so its units are worked out once: every
// timeline answer reads the same past versions again, and parsing them is most
// of its work. The oldest are let go past a bound, to keep memory flat.
const UNITS_KEPT = 512;
const unitsCache = new Map<string, Unit[]>();

export function unitsOf(markdown: string): Unit[] {
  const kept = unitsCache.get(markdown);
  if (kept) {
    // Used again: to the back of the line, so the oldest unused go first.
    unitsCache.delete(markdown);
    unitsCache.set(markdown, kept);
    return kept;
  }
  const out: Unit[] = [];
  forEachChangeUnit(asSeen(markdownToDoc(markdown)), (unit) => out.push({ key: JSON.stringify(unit.node.toJSON()), text: unitText(unit.node) }));
  unitsCache.set(markdown, out);
  if (unitsCache.size > UNITS_KEPT) unitsCache.delete(unitsCache.keys().next().value!);
  return out;
}

/**
 * The paragraph the parser adds after a text that ends in anything else, such
 * as a list. It is on no line of the text, and nobody wrote it.
 */
export function isAddedParagraph(unit: Unit | undefined): boolean {
  return unit?.key === unitsOf("")[0].key;
}

/** A touch with the unit's key after it, so a unit put back as it was can be told from one only reworded. */
export interface KeyedTouch extends ChangeTouch {
  key: string;
}

interface Tracked extends Unit {
  wasKey: string | null;
  was: string | null;
  touches: KeyedTouch[];
}

interface Removal {
  text: string;
  actor: EventActor;
  at: string;
}

/** Edits by two or more authors, this many in all, read as back and forth. */
const CHURN_EDITS = 3;

export function uniqueActors(actors: readonly EventActor[]): EventActor[] {
  const seen = new Set<string>();
  return actors.filter((a) => (seen.has(a.name) ? false : (seen.add(a.name), true)));
}

/**
 * The baseline a reader asked for instead of what is not accepted yet: a
 * version they name, or "check" for the last check (none: no baseline).
 */
export function baselineOf(input: {
  asked: number | "check";
  check: { version: number; name: string } | null;
}): { since: number | null; from: ChangesFrom | null } {
  const { asked, check } = input;
  if (typeof asked === "number") return { since: asked, from: { kind: "visit" } };
  return check ? { since: check.version, from: { kind: "check", name: check.name } } : { since: null, from: null };
}

type ChangesInput = {
  versions: readonly TimelineVersion[];
  since: number | null;
  from?: ChangesFrom | null;
  markdown: string;
  /** Version 0, when `versions` do not start there (the server reads only the recent ones). */
  first?: VersionWriterAt | null;
};

/** A version's writer and time: enough to say who made the document. */
export type VersionWriterAt = { at: number; author?: string; agents?: string[]; mixed?: boolean };

/** Who made the document and when, from version 0. */
export function createdOf(first: VersionWriterAt | null | undefined): { actor: EventActor; at: string } | null {
  return first ? { actor: versionActor(first), at: new Date(first.at).toISOString() } : null;
}

/** What changed in each unit since `since`, and who changed it. A unit's history is left out: lineHistory gives it. */
export function inlineChanges(input: ChangesInput): InlineChanges {
  return tracked(input).changes;
}

/** One unit's history since `since`, oldest first, for the popover that asks for it. Null: that unit has no changes. */
export function lineHistory(input: ChangesInput, index: number): { was: string | null; history: ChangeTouch[] } | null {
  const { changes, touches } = tracked(input);
  const unit = changes.units.find((u) => u.index === index);
  return unit ? { was: unit.was, history: touches.get(index)!.map(plainTouch) } : null;
}

/** A touch as callers see it, without the key it carries here. */
export function plainTouch(t: KeyedTouch): ChangeTouch {
  return { version: t.version, at: t.at, actor: t.actor, text: t.text };
}

/**
 * Every unit of `markdown` with each version's hand on it since version
 * `since`, oldest first, by its index in `markdown`. Null when there is no
 * version `since`.
 */
export function touchesSince(versions: readonly TimelineVersion[], since: number, markdown: string): KeyedTouch[][] | null {
  const baseline = versions.find((v) => v.index === since);
  return baseline ? replay(versions, baseline, markdown).state.map((u) => u.touches) : null;
}

/** Whether there is anything to mark, from the units changed and removed. */
export function modeOf(units: readonly UnitChange[], removed: readonly RemovedRun[]): InlineChangesMode {
  return units.length + removed.length ? "inline" : "none";
}

/** Two or more authors, back and forth: worth a look. */
export function isChurn(authors: readonly EventActor[], edits: number): boolean {
  return authors.length >= 2 && edits >= CHURN_EDITS;
}

function tracked(input: ChangesInput): { changes: InlineChanges; touches: Map<number, KeyedTouch[]> } {
  const { versions, since, markdown } = input;
  const from = input.from ?? null;
  const created = createdOf(input.first === undefined ? versions[0] : input.first);
  const latest = versions.at(-1)?.index ?? null;
  const current = unitsOf(markdown);
  const empty: InlineChanges = { mode: "none", since, from, latest, created, units: [], removed: [], total: current.length };
  const touches = new Map<number, KeyedTouch[]>();
  if (since === null) return { changes: { ...empty, mode: versions.length ? "new" : "none" }, touches };
  const baseline = versions.find((v) => v.index === since);
  if (!baseline) return { changes: empty, touches };
  const { state, anchored } = replay(versions, baseline, markdown);

  const units: UnitChange[] = [];
  state.forEach((u, index) => {
    let kind: UnitChangeKind | null;
    if (u.was === null) kind = "added";
    else if (u.was !== u.text) kind = "changed";
    else kind = u.wasKey === u.key ? null : "format";
    if (!kind || u.touches.length === 0) return;
    const authors = uniqueActors(u.touches.map((t) => t.actor));
    touches.set(index, u.touches);
    units.push({ index, kind, was: u.was, authors, edits: u.touches.length, churn: isChurn(authors, u.touches.length) });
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
  return { changes: { mode: modeOf(units, removed), since, from, latest, created, units, removed, total: current.length }, touches };
}

/** The units of `markdown`, walked from `baseline` version by version, and what was removed on the way. */
function replay(versions: readonly TimelineVersion[], baseline: TimelineVersion, markdown: string): { state: Tracked[]; anchored: Map<Tracked | null, Removal[]> } {
  const since = baseline.index;
  let state: Tracked[] = unitsOf(baseline.content).map((u) => ({ ...u, wasKey: u.key, was: u.text, touches: [] }));
  // Removals, anchored to the unit they sat before (by object), or the end.
  let anchored = new Map<Tracked | null, Removal[]>();

  const steps = versions
    .filter((v) => v.index > since)
    .map((v) => ({ version: v.index, at: new Date(v.at).toISOString(), actor: versionActor(v), content: v.content }));
  const last = steps.at(-1);
  if ((last?.content ?? baseline.content) !== markdown) {
    // Text not yet in the history (typed a moment ago): who typed it is not
    // known until its version is recorded, so nobody is named. Crediting
    // whoever wrote last put an agent's name on a person's words.
    steps.push({ version: (last?.version ?? since) + 1, at: new Date().toISOString(), actor: versionActor({}), content: markdown });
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
    const touch = (u: Unit): KeyedTouch[] => (isAddedParagraph(u) ? [] : [{ version: step.version, at: step.at, actor: step.actor, text: u.text, key: u.key }]);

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
        if (k < paired) place({ ...old, key: add[k].key, text: add[k].text, touches: [...old.touches, ...touch(add[k])] });
        // Gone: a baseline unit is a removal to show; one added since was never seen, so is nothing.
        else if (old.was !== null) pending.push({ text: old.was, actor: step.actor, at: step.at });
      }
      for (let k = paired; k < add.length; k++) place({ ...add[k], wasKey: null, was: null, touches: touch(add[k]) });
    }
    pending.push(...(anchored.get(null) ?? []));
    if (pending.length) nextAnchored.set(null, pending);
    state = out;
    anchored = nextAnchored;
  }
  return { state, anchored };
}

/** A name as the reader should see it: "you" when it is theirs. */
export function nameFor(name: string, viewer: string | null | undefined): string {
  return name === viewer ? "you" : name;
}

/**
 * The changes as `viewer` should see them: the last check named "you" when it
 * was theirs.
 */
export function changesFor(changes: InlineChanges, viewer: string | null | undefined): InlineChanges {
  if (!viewer || changes.from?.kind !== "check") return changes;
  return { ...changes, from: { kind: "check", name: nameFor(changes.from.name, viewer) } };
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
