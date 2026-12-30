import { isJsonObject, type Json, type JsonObject } from "@markbase/shared/json";
import type { OwnRunEnd } from "./dream";
import { isUuid } from "./dream-source";
import type { MarkdreamAgentResult, MarkdreamAnchor, MarkdreamFinding, MarkdreamPage, MarkdreamPlace, MarkdreamTarget } from "./markdream";

// What an owner's own run hands in, read strictly. The service's result comes
// from a program we run; this one comes from a computer we do not. So each
// field is taken by name and checked, and nothing else is kept.

/** Characters of the reason a run gives for ending without a result. */
const MOST_REASON = 300;

/** What is wrong with it, for whoever wrote the program that sent it. */
export class OwnRunError extends Error {}

function wrong(where: string, what: string): never {
  throw new OwnRunError(`${where} ${what}.`);
}

const object = (v: Json | undefined, where: string): JsonObject => (isJsonObject(v) ? v : wrong(where, "must be an object"));
const text = (v: Json | undefined, where: string): string => (typeof v === "string" ? v : wrong(where, "must be a text"));
const id = (v: Json | undefined, where: string): string => (typeof v === "string" && isUuid(v) ? v : wrong(where, "must be the id of a file"));
const list = <T>(v: Json | undefined, where: string, each: (item: Json, where: string) => T): T[] => (Array.isArray(v) ? v.map((item, i) => each(item, `${where}[${i}]`)) : wrong(where, "must be a list"));
const oneOf = <const T extends string>(v: Json | undefined, where: string, all: readonly T[]): T => all.find((one) => one === v) ?? wrong(where, `must be one of ${all.join(", ")}`);

/** The name of a page's file: it stays in the folder the page is in. */
const slug = (v: Json | undefined, where: string): string => (typeof v === "string" && /^[^/\\\0]{1,200}$/.test(v) && !v.startsWith(".") ? v : wrong(where, "must be the name of a file"));

function page(v: Json, where: string): MarkdreamPage {
  const p = object(v, where);
  const about = { id: id(p.id, `${where}.id`), slug: slug(p.slug, `${where}.slug`), title: text(p.title, `${where}.title`) };
  const status = oneOf(p.status, `${where}.status`, ["live", "merged", "archived", "removed"]);
  if (status === "live") return { ...about, status, text: text(p.text, `${where}.text`), ...(p.base === undefined ? {} : { base: text(p.base, `${where}.base`) }) };
  if (p.into === null || p.into === undefined) return { ...about, status, into: null };
  const into = object(p.into, `${where}.into`);
  return { ...about, status, into: { id: id(into.id, `${where}.into.id`), slug: slug(into.slug, `${where}.into.slug`) } };
}

function anchor(v: Json | undefined, where: string): MarkdreamAnchor {
  const a = object(v, where);
  const { line } = a;
  if (typeof line !== "number" || !Number.isInteger(line) || line < 1) wrong(`${where}.line`, "must be the number of a line");
  return { exact: text(a.exact, `${where}.exact`) || wrong(`${where}.exact`, "must have words"), prefix: text(a.prefix, `${where}.prefix`), suffix: text(a.suffix, `${where}.suffix`), line };
}

/** A passage of a document, or all of it (no anchor). An agent reports nothing about the dream's own pages. */
function place(v: Json, where: string): MarkdreamPlace {
  const p = object(v, where);
  return { in: oneOf(p.in, `${where}.in`, ["document"]), id: id(p.id, `${where}.id`), title: text(p.title, `${where}.title`), anchor: p.anchor === null ? null : anchor(p.anchor, `${where}.anchor`) };
}

function target(v: Json, where: string): MarkdreamTarget {
  const { newText, unaccepted } = object(v, where);
  return { ...place(v, where), ...(newText === undefined ? {} : { newText: text(newText, `${where}.newText`) }), ...(unaccepted === true && { unaccepted }) };
}

function finding(v: Json, where: string): MarkdreamFinding {
  const f = object(v, where);
  const targets = list(f.targets, `${where}.targets`, target);
  const evidence = list(f.evidence, `${where}.evidence`, place);
  if (targets.length === 0 || new Set([...targets, ...evidence].map((p) => p.id)).size < 2) wrong(where, "must be about two documents");
  const kind = oneOf(f.kind, `${where}.kind`, ["conflict", "outdated"]);
  // All of a document can be out of date. The one that replaced it says so in a passage.
  if ([...targets.slice(kind === "outdated" ? 1 : 0), ...evidence].some((p) => !p.anchor) || (!targets[0].anchor && evidence.length === 0)) wrong(where, "must have the passages it is about");
  return {
    id: text(f.id, `${where}.id`) || wrong(`${where}.id`, "must not be empty"),
    kind,
    action: oneOf(f.action, `${where}.action`, ["change"]),
    reason: text(f.reason, `${where}.reason`),
    ...(f.from === undefined ? {} : { from: text(f.from, `${where}.from`) }),
    targets,
    evidence,
  };
}

function resultOf(v: Json): MarkdreamAgentResult {
  const r = object(v, "result");
  return {
    pages: list(r.pages, "result.pages", page),
    findings: list(r.findings, "result.findings", finding),
    settled: list(r.settled, "result.settled", text),
    done: list(r.done, "result.done", id),
    failed: list(r.failed, "result.failed", (f, where) => ({ id: id(object(f, where).id, `${where}.id`), error: text(object(f, where).error, `${where}.error`) })),
    ...(typeof r.read === "number" && Number.isInteger(r.read) && r.read >= 0 && { read: r.read }),
    ...(r.filled === undefined ? {} : { filled: list(r.filled, "result.filled", filledFile) }),
    ...(r.templates === undefined ? {} : { templates: list(r.templates, "result.templates", id) }),
    ...(r.start === undefined ? {} : { start: list(r.start, "result.start", line) }),
    ...(r.missing === undefined ? {} : { missing: list(r.missing, "result.missing", line) }),
    endedBy: r.endedBy === null || r.endedBy === undefined ? null : oneOf(r.endedBy, "result.endedBy", ["limit", "model"]),
  };
}

function filledFile(v: Json, where: string): NonNullable<MarkdreamAgentResult["filled"]>[number] {
  const f = object(v, where);
  return { template: id(f.template, `${where}.template`), text: text(f.text, `${where}.text`), ...(f.base === undefined ? {} : { base: text(f.base, `${where}.base`) }) };
}

/** A line of where to look for what. */
const line = (v: Json, where: string): string => (/[\r\n]/.test(text(v, where)) ? wrong(where, "must be one line") : text(v, where));

/** The run and what it ended with, or an OwnRunError. */
export function readOwnRun(body: Json): OwnRunEnd & { run: string } {
  const b = object(body, "The body");
  const { cost = null } = b;
  if (cost !== null && (typeof cost !== "number" || !(cost >= 0))) wrong("cost", "must be a number of dollars");
  const result = b.result === null || b.result === undefined ? null : resultOf(b.result);
  return {
    run: id(b.run, "run"),
    result,
    error: result ? null : text(b.error, "error").trim().slice(0, MOST_REASON) || wrong("error", "must say why there is no result"),
    cost,
  };
}
