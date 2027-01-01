import { diffArrays } from "diff";
import { asSeen } from "./inline-nesting";
import type { JSONValue } from "./types";
import { linesOf, markdownToDoc, splitFrontmatter } from "./markdown";
import { meaningOf, type Confirmation, type VersionText } from "./doc-status";
import { agentName, agentsText } from "./versions";

// The timeline of a document: what happened to it, in order, from typed
// events. Design: "Doc Timeline Panel" (the canvas) and "Doc freshness:
// linking code and docs" in the Markbase vault.
//
// Every entry is worked out from a record, never written as prose: a version
// in the document's history, a confirmation the server recorded, or an event
// a tool sent (a PR merged on GitHub, an incident on Grafana OnCall) that was
// linked to the document. The words of a line are a fixed template per kind,
// filled from the record's fields, so a line can be trusted at 3am because no
// model wrote it. The one place an agent's own words appear is a card: the
// new text of an edit, which the history holds anyway.

export type DocEventKind =
  | "pr.merged"
  | "commit.pushed"
  | "incident.triggered"
  | "incident.resolved"
  | "doc.created"
  | "doc.edited"
  | "doc.confirmed"
  | "property.set";

export type DocEventSource = "github" | "grafana" | "markbase";

/** The tools a vault takes events from over a webhook; "markbase" is the document's own history. */
export const WEBHOOK_SOURCES = ["github", "grafana"] as const satisfies readonly Exclude<DocEventSource, "markbase">[];
export type WebhookSource = (typeof WEBHOOK_SOURCES)[number];

export function isWebhookSource(value: string | null | undefined): value is WebhookSource {
  return (WEBHOOK_SOURCES as readonly string[]).includes(value ?? "");
}

/** A vault's webhook for one tool, as docs_listWebhooks answers it: never its secret. */
export interface WebhookConnection {
  id: string;
  source: WebhookSource;
  vault_id: string;
  /** GitHub: "owner/name" as the vault's owner typed it. */
  repository: string | null;
  /** Where the tool sends its deliveries. */
  url: string;
  created_at: string;
  last_received_at: string | null;
}

/** What docs_createWebhook answers: the webhook and its secret, shown this once. */
export interface NewWebhookSecret extends WebhookConnection {
  secret: string;
  /** False: an existing webhook was given a new secret, and the old one stopped working. */
  created: boolean;
  /** The tool's own setup steps. */
  how: string;
}

/** What a vault's connections have seen (docs_vaultKnown), for the Properties panel to offer. */
export interface VaultKnown {
  /** The repository its GitHub connection names. */
  repository: string | null;
  /** Every path its code changes touched, sorted. */
  paths: string[];
  /** Every service its incidents named, sorted. */
  services: string[];
}

/** Why an outside event is on this document's timeline. */
export type LinkReason = "covers" | "mentions" | "service" | "read_during" | "self";

/** Who did it, as the timeline names them. */
export interface EventActor {
  /** "Sam", "Jessie's Claude", "Claude". */
  name: string;
  agent: boolean;
}

/** The structured fields a line or card is filled from; which ones depends on the kind. */
export interface DocEventFields {
  /** pr.merged, commit.pushed: the changed files; as a tool sent them, every one; once linked, the ones that touch this document. */
  files?: string[];
  /** The one named in the line, and the step of this document that names it. */
  file?: string;
  step?: number;
  /** incident.*: as the pager sent them. */
  service?: string;
  severity?: string;
  /** incident.resolved: resolved_at minus triggered_at. */
  duration_s?: number;
  /** incident.triggered: who read this document during the incident ("Jessie's Claude"). */
  reader?: string;
  /** property.set: the field and its new value (null: removed). */
  key?: string;
  value?: JSONValue;
  /** doc.edited: the new text of the lines that changed, and how many. */
  text?: string;
  /** doc.edited that only took words out: the lines it removed, as they read before. */
  gone?: string;
  added?: number;
  removed?: number;
  /** doc.*: the version in the history. */
  version?: number;
}

export interface DocEvent {
  /** Stable: `version:3`, `confirmation:<id>`, `github:<external id>`. */
  id: string;
  kind: DocEventKind;
  source: DocEventSource;
  /** ISO 8601, from the record: the tool's own time for an outside event. */
  at: string;
  actor: EventActor;
  /** A PR's or incident's title. */
  title?: string;
  /** What the chip shows: "#512", "INC-530". */
  ref?: string;
  url?: string | null;
  fields: DocEventFields;
  link: { reason: LinkReason; detail?: string };
}

/** An outside event as the server stores it (docs.doc_events), linked to one document. */
export interface StoredDocEvent {
  id: string;
  source: Exclude<DocEventSource, "markbase">;
  kind: Extract<DocEventKind, "pr.merged" | "commit.pushed" | "incident.triggered" | "incident.resolved">;
  external_id: string;
  at: string;
  actor_name: string;
  title: string | null;
  ref: string | null;
  url: string | null;
  fields: DocEventFields;
  link_reason: LinkReason;
  link_detail: string | null;
}

/** A confirmation with the name the timeline shows and the version it was made against. */
export interface TimelineConfirmation extends Confirmation {
  id: string;
  name: string;
  version: number;
}

export interface TimelineVersion extends VersionText {
  index: number;
}

export interface TimelineInput {
  /** Oldest first, the versions to list, with their text: every one, or the newest (`anchored`). */
  versions: readonly TimelineVersion[];
  /** `versions[0]` is only the text before the first one listed, not the version that made the document. */
  anchored?: boolean;
  /** Versions before this one are not listed (the server reads the newest): absent when all are. */
  older?: number;
  /** The text the last check saw, when its version is not in `versions`. */
  checkText?: string;
  /** Changes the versions made after the last check, when its version is not in `versions`. */
  versionChangesSinceCheck?: number;
  /** Oldest first. */
  confirmations: readonly TimelineConfirmation[];
  external: readonly StoredDocEvent[];
  /** The text now, for what changed since the last check. */
  markdown: string;
  /** The repository ("owner/name") the vault's GitHub connection names, for a code event that carries no URL of its own. */
  repository?: string | null;
}

export interface Timeline {
  /** Oldest first. */
  events: DocEvent[];
  /** The latest confirmation, whoever made it, named as the timeline names them; null when nobody ever did. */
  last_check: TimelineConfirmation | null;
  /** Events after the last check that outdate the text: edits, property changes, code changes. */
  changes_since: number;
  /** Indexes of the document's change units (blocks, or items of a top-level list) that are new or changed since the last check. */
  changed_blocks: number[];
  /** Versions before this one are not listed: ask with `before` for the page before. Absent when every version is. */
  older?: number;
}

/** The kinds that count as a change to what the document says or depends on. */
const CHANGE_KINDS: ReadonlySet<DocEventKind> = new Set(["doc.edited", "property.set", "pr.merged", "commit.pushed"]);

/** The step number of an ordered-list line (`3. …`, `3) …`), or null. */
export function stepOf(line: string): number | null {
  const m = /^\s*(\d+)[.)]\s/.exec(line);
  return m ? Number(m[1]) : null;
}

/**
 * The first line of the body that names `file`, and the step it is, when the
 * line is a numbered step. What "named in step 3" is worked out from.
 */
export function mentionOf(markdown: string, file: string): { line: string; step: number | null } | null {
  if (!file) return null;
  const { body } = splitFrontmatter(markdown);
  for (const line of linesOf(body)) {
    if (line.includes(file)) return { line, step: stepOf(line) };
  }
  return null;
}

/** "38 min", "2 h 5 min", "45 s". */
export function durationText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** Who a version credits, as the timeline names them. */
export function versionActor(v: { author?: string; agents?: string[]; mixed?: boolean; onDisk?: true }): EventActor {
  const agents = (v.agents ?? []).map(agentName).join(" + ");
  if (agents && !v.mixed) return { name: agentsText(v.author, v.agents ?? []), agent: true };
  if (agents && v.mixed) return { name: `${v.author ?? "Someone"} + ${agents}`, agent: true };
  // Who wrote a file on someone's computer is not known: not their own typing, then.
  return { name: v.onDisk ? `${v.author ?? "Someone"} (file)` : (v.author ?? "Someone"), agent: false };
}

/** The actor of a confirmation: `human:<id>` with the resolved name, `agent:<tool>` by its label. */
export function confirmationActor(c: { by: string; name: string }): EventActor {
  const agent = c.by.startsWith("agent:");
  return { name: agent ? agentName(c.name) : c.name, agent };
}

function valueText(value: JSONValue): string {
  if (value === null) return "";
  if (Array.isArray(value)) return value.map((v) => valueText(v as JSONValue)).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** What a version changed in the body: the new lines, counts, and the step the first change is in. */
/**
 * Whether a markdown line says anything: an empty list item ("- ", "1.") or a
 * bare heading mark is what is left when an edit empties a line, not text.
 */
function hasWords(line: string): boolean {
  return line.replace(/^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])(?:\s+\[[ xX]\])?(?=\s|$)|#{1,6}(?=\s|$))?/, "").trim() !== "";
}

function bodyChange(before: string, after: string): { text: string; gone: string; added: number; removed: number; step: number | null; verb: "added" | "changed" } {
  const parts = diffArrays(linesOf(before), linesOf(after));
  const text: string[] = [];
  const gone: string[] = [];
  let added = 0;
  let removed = 0;
  let step: number | null = null;
  let seen = false;
  for (const part of parts) {
    if (part.added) {
      added += part.value.length;
      for (const line of part.value) {
        if (hasWords(line)) text.push(line);
        if (!seen && hasWords(line)) {
          step = stepOf(line);
          seen = true;
        }
      }
    } else if (part.removed) {
      removed += part.value.length;
      gone.push(...part.value.filter(hasWords));
      const first = part.value.find(hasWords);
      if (!seen && first !== undefined) {
        step = stepOf(first);
        seen = true;
      }
    }
  }
  // What went is said only when nothing came in its place: otherwise the new text says it.
  return { text: text.join("\n"), gone: text.length ? "" : gone.join("\n"), added, removed, step, verb: removed === 0 ? "added" : "changed" };
}

/** The front matter keys whose value differs between two texts, with the new value (null: removed). */
function propertyChanges(before: string, after: string): { key: string; value: JSONValue }[] {
  const a = splitFrontmatter(before).frontmatter ?? {};
  const b = splitFrontmatter(after).frontmatter ?? {};
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  const out: { key: string; value: JSONValue }[] = [];
  for (const key of keys) {
    const was = JSON.stringify(a[key] ?? null);
    const now = JSON.stringify(b[key] ?? null);
    if (was !== now) out.push({ key, value: b[key] ?? null });
  }
  return out;
}

/**
 * How many change events one version makes on the timeline, from the text
 * before it: one per property it set or removed, and one when it changed what
 * the text says. As eventsOfVersions counts them, without making them.
 */
export function versionChangeCount(before: string, after: string): number {
  return propertyChanges(before, after).length + (meaningOf(before) !== meaningOf(after) ? 1 : 0);
}

/** The node types whose items are units of their own, so one changed step is one mark. */
const LIST_TYPES: ReadonlySet<string> = new Set(["bulletList", "orderedList", "taskList"]);

/**
 * A node that can change on its own: a top-level block, or an item of a
 * top-level list. The front matter node is not one.
 */
export interface ChangeUnit {
  node: {
    type: { name: string };
    nodeSize: number;
    toJSON(): unknown;
    /** Every node inside, for the unit's words (unitWords). */
    descendants?(each: (child: { isText: boolean; isTextblock?: boolean; text?: string | null; type?: { name: string } }, pos: number) => boolean | void): void;
  };
  /** The unit's position in the document, for a decoration. */
  pos: number;
}

/**
 * Walk a document's change units in order, calling `each` with the unit and
 * its index. One walk for the timeline, which counts the units that changed,
 * and the editor, which marks them: both must agree on what the n-th unit is.
 */
export function forEachChangeUnit(
  doc: { forEach(cb: (node: ChangeUnit["node"] & { forEach(cb: (child: ChangeUnit["node"], offset: number) => void): void }, offset: number) => void): void },
  each: (unit: ChangeUnit, index: number) => void,
): void {
  let index = 0;
  doc.forEach((node, offset) => {
    if (node.type.name === "frontmatter") return;
    if (LIST_TYPES.has(node.type.name)) {
      node.forEach((item, itemOffset) => each({ node: item, pos: offset + 1 + itemOffset }, index++));
      return;
    }
    each({ node, pos: offset }, index++);
  });
}

/** The change units of a markdown text, each as a comparable string. */
function blocksOf(markdown: string): string[] {
  const out: string[] = [];
  forEachChangeUnit(asSeen(markdownToDoc(markdown)), (unit) => out.push(JSON.stringify(unit.node.toJSON())));
  return out;
}

/** The indexes, in `after`, of change units that are not in `before` as they are. */
export function changedBlocks(before: string, after: string): number[] {
  const out: number[] = [];
  let at = 0;
  for (const part of diffArrays(blocksOf(before), blocksOf(after))) {
    if (part.removed) continue;
    if (part.added) for (let i = 0; i < part.value.length; i++) out.push(at + i);
    at += part.value.length;
  }
  return out;
}

/** The events the history gives: one creation, then an edit and/or property changes per version. */
export function eventsOfVersions(versions: readonly TimelineVersion[], anchored = false): DocEvent[] {
  const out: DocEvent[] = [];
  versions.forEach((v, i) => {
    const at = new Date(v.at).toISOString();
    const actor = versionActor(v);
    if (i === 0) {
      // The text before the first version listed: no event of its own.
      if (anchored) return;
      out.push({ id: `version:${v.index}`, kind: "doc.created", source: "markbase", at, actor, fields: { version: v.index }, link: { reason: "self" } });
      return;
    }
    const before = versions[i - 1].content;
    for (const change of propertyChanges(before, v.content)) {
      out.push({
        id: `version:${v.index}:${change.key}`,
        kind: "property.set",
        source: "markbase",
        at,
        actor,
        fields: { key: change.key, value: change.value, version: v.index },
        link: { reason: "self" },
      });
    }
    if (meaningOf(before) !== meaningOf(v.content)) {
      const change = bodyChange(splitFrontmatter(before).body, splitFrontmatter(v.content).body);
      out.push({
        id: `version:${v.index}`,
        kind: "doc.edited",
        source: "markbase",
        at,
        actor,
        title: change.verb,
        fields: {
          text: change.text,
          ...(change.gone ? { gone: change.gone } : {}),
          added: change.added,
          removed: change.removed,
          version: v.index,
          ...(change.step === null ? {} : { step: change.step }),
        },
        link: { reason: "self" },
      });
    }
  });
  return out;
}

function eventOfConfirmation(c: TimelineConfirmation): DocEvent {
  return { id: `confirmation:${c.id}`, kind: "doc.confirmed", source: "markbase", at: c.at, actor: confirmationActor(c), fields: { version: c.version }, link: { reason: "self" } };
}

/**
 * Where a merged PR or a pushed commit is on GitHub, from the repository the
 * vault's connection names, for an event that came without a URL. A PR's
 * `external_id` is its number, a commit's is its sha; nothing else has a page.
 */
export function githubUrlOf(repository: string | null | undefined, e: Pick<StoredDocEvent, "source" | "kind" | "external_id">): string | null {
  if (!repository || e.source !== "github") return null;
  if (e.kind === "pr.merged") return `https://github.com/${repository}/pull/${e.external_id}`;
  if (e.kind === "commit.pushed") return `https://github.com/${repository}/commit/${e.external_id}`;
  return null;
}

function eventOfStored(e: StoredDocEvent, repository: string | null | undefined): DocEvent {
  return {
    id: `${e.source}:${e.id}`,
    kind: e.kind,
    source: e.source,
    at: e.at,
    actor: { name: e.actor_name, agent: false },
    ...(e.title === null ? {} : { title: e.title }),
    ...(e.ref === null ? {} : { ref: e.ref }),
    url: e.url ?? githubUrlOf(repository, e),
    fields: e.fields,
    link: { reason: e.link_reason, ...(e.link_detail === null ? {} : { detail: e.link_detail }) },
  };
}

/** The whole timeline of a document, oldest first, with what changed since it was last checked. */
export function timelineOf(input: TimelineInput): Timeline {
  const events = [
    ...eventsOfVersions(input.versions, input.anchored),
    ...input.confirmations.map(eventOfConfirmation),
    ...input.external.map((e) => eventOfStored(e, input.repository)),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));

  const last = input.confirmations.at(-1) ?? null;
  const last_check = last ? { ...last, name: confirmationActor(last).name } : null;
  const since = last ? Date.parse(last.at) : -Infinity;
  const counted = input.versionChangesSinceCheck;
  // The versions' own changes are counted for the timeline when the check is
  // older than the versions listed; the rest (code changes) by time, as listed.
  const changes_since = last
    ? events.filter((e) => CHANGE_KINDS.has(e.kind) && Date.parse(e.at) > since && (counted === undefined || !e.id.startsWith("version:"))).length + (counted ?? 0)
    : 0;
  const baseline = last ? (input.versions.find((v) => v.index === last.version)?.content ?? input.checkText) : undefined;
  const changed_blocks = baseline === undefined ? [] : changedBlocks(baseline, input.markdown);
  return { events, last_check, changes_since, changed_blocks, ...(input.older ? { older: input.older } : {}) };
}

/** The parts of a one-line entry: who (bold), what they did, a chip for the linked thing, the rest. */
export interface EventLine {
  who: string | null;
  verb: string;
  chip: { text: string; url: string | null } | null;
  rest: string;
}

/** Whether the entry is shown as a card (an edit, with its text) or a line. */
export function isCard(e: DocEvent): boolean {
  return e.kind === "doc.edited";
}

/** The fixed words of an entry, filled from its fields. */
export function eventLine(e: DocEvent): EventLine {
  const f = e.fields;
  const where = f.file ? `, which changed ${f.file}${f.step ? `, named in step ${f.step}` : ""}` : "";
  switch (e.kind) {
    case "pr.merged":
      return { who: e.actor.name, verb: "merged", chip: { text: [e.ref, e.title].filter(Boolean).join(" "), url: e.url ?? null }, rest: where };
    case "commit.pushed":
      return { who: e.actor.name, verb: "pushed", chip: { text: [e.ref, e.title].filter(Boolean).join(" "), url: e.url ?? null }, rest: where };
    case "incident.triggered": {
      const about = [f.severity, e.title].filter(Boolean).join(", ");
      const reader = f.reader ? `. ${f.reader} read this` : "";
      return { who: null, verb: "triggered", chip: { text: e.ref ?? "incident", url: e.url ?? null }, rest: `${about ? `, ${about}` : ""}${reader}` };
    }
    case "incident.resolved":
      return { who: null, verb: "resolved", chip: { text: e.ref ?? "incident", url: e.url ?? null }, rest: f.duration_s === undefined ? "" : ` after ${durationText(f.duration_s)}` };
    case "doc.created":
      return { who: e.actor.name, verb: "created the document", chip: null, rest: "" };
    case "doc.confirmed":
      return { who: e.actor.name, verb: "checked it", chip: null, rest: "" };
    case "property.set":
      return f.value === null || f.value === undefined
        ? { who: e.actor.name, verb: "removed", chip: null, rest: ` ${f.key ?? ""}` }
        : { who: e.actor.name, verb: "set", chip: null, rest: ` ${f.key ?? ""} to ${valueText(f.value)}` };
    case "doc.edited":
      return { who: e.actor.name, verb: f.step ? `${e.title ?? "changed"} step ${f.step}` : "edited the text", chip: null, rest: "" };
  }
}
