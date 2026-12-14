import { isJsonObject, type Json } from "../json";
import { splitFrontmatter } from "./markdown";

// Flags: what Markbase works out is wrong with a document. This is the
// part that touches nothing: the vocabulary, what the model is asked, how its
// answers are read, and what a verdict turns into. The database and the scan
// are in @markbase/docs/server. Design: docs/doc-flags-pipeline.md.

/** Where a signal comes from. A new connector is a new name here and an adapter. */
export const SIGNAL_SOURCES = ["vault"] as const;
export type SignalSource = (typeof SIGNAL_SOURCES)[number];

export function isSignalSource(value: string | null | undefined): value is SignalSource {
  return (SIGNAL_SOURCES as readonly string[]).includes(value ?? "");
}

export const FLAG_KINDS = ["conflict", "outdated", "unchecked"] as const;
export type FlagKind = (typeof FLAG_KINDS)[number];

export function isFlagKind(value: string | null | undefined): value is FlagKind {
  return (FLAG_KINDS as readonly string[]).includes(value ?? "");
}

export type FlagStatus = "open" | "resolved" | "dismissed";

/** What a piece of evidence is to its flag. */
export type EvidenceRole = "side" | "outdated" | "cause" | "subject";

/** One message to the model. The server's client takes this shape as it is. */
export interface ModelMessage {
  role: "system" | "user";
  content: string;
}

/** A checkable statement as the model read it out of a text. */
export type ExtractedStatement = {
  subject: string;
  value: string;
  quote: string;
};

/** A statement as the comparison needs it, whichever table row it came from. */
export interface StatementSide {
  id: string;
  docId: string;
  title: string;
  factKey: string;
  subject: string;
  value: string;
  quote: string;
  /** ISO 8601: when it was stated. */
  asOf: string;
  /** The document is marked deprecated in its front matter. */
  deprecated: boolean;
}

/** How two statements relate, as the judge rules. */
export const VERDICTS = ["agrees", "conflicts", "supersedes", "unrelated"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** One piece of evidence a flag is recorded with. */
export interface EvidencePlan {
  docId: string;
  statementId: string | null;
  role: EvidenceRole;
  quote: string | null;
}

/** A flag as the scan decides it, before it is stored. */
export interface FlagPlan {
  kind: FlagKind;
  factKey: string;
  how: string;
  evidence: EvidencePlan[];
  /** More that tells one state of the flag from the next, where the evidence alone does not: an unchecked document's last change. */
  stamp?: string;
}

/** The most statements kept from one document: a long reference page must not flood the table. */
export const MAX_STATEMENTS_PER_DOC = 30;
/** The most text handed to the model at once. */
export const CHUNK_CHARS = 6000;
/** The most pairs one document's judge call rules on. */
export const MAX_PAIRS = 40;

/**
 * The key two statements share when they are about the same fact, as far as words
 * alone can tell: the subject in lower case, its words joined by dots. The
 * judge pulls differently worded subjects together afterwards.
 */
export function factKeyOf(subject: string): string {
  const key = subject
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, ".")
    .replace(/^\.+|\.+$/g, "");
  return key || "unnamed";
}

/** A value as it is compared: case, surrounding space and a trailing full stop don't make two values differ. */
export function sameValue(a: string, b: string): boolean {
  const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.。]+$/, "");
  return norm(a) === norm(b);
}

/**
 * A document's body in pieces the model can take, cut at blank lines. Front
 * matter is left out: it is declarations, read by other means.
 */
export function chunksOf(markdown: string, max: number = CHUNK_CHARS): string[] {
  const body = splitFrontmatter(markdown).body.trim();
  if (!body) return [];
  const chunks: string[] = [];
  let current = "";
  for (const block of body.split(/\n{2,}/)) {
    // A single block longer than the limit is cut where it stands.
    const pieces: string[] = [];
    for (let at = 0; at < block.length; at += max) pieces.push(block.slice(at, at + max));
    for (const piece of pieces) {
      if (current && current.length + piece.length + 2 > max) {
        chunks.push(current);
        current = "";
      }
      current = current ? `${current}\n\n${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** What the model is asked, to read the statements out of one piece of a document. */
export function extractionPrompt(title: string, chunk: string): ModelMessage[] {
  return [
    {
      role: "system",
      content: [
        "You read a team's document and list the checkable facts it states.",
        "A checkable fact is one another document could contradict: a price, a date, a number, a limit, who owns something, a decision that was made, what a thing is called, where a file lives, whether something exists or is supported.",
        "Leave out opinions, plans without a decision, questions, examples, and narrative.",
        'Answer with JSON only: {"statements":[{"subject":"...","value":"...","quote":"..."}]}.',
        "subject: what the fact is about, in a few plain words, as specific as the text allows (\"Pro plan monthly price\", not \"price\").",
        "value: what the document says it is, as short as it can be.",
        "quote: the one sentence or line it comes from, copied exactly.",
        'If there are none, answer {"statements":[]}.',
      ].join("\n"),
    },
    { role: "user", content: `Document: ${title || "Untitled"}\n\n${chunk}` },
  ];
}

const text = (value: Json | undefined): string => (typeof value === "string" ? value.trim() : "");

/** The statements in the model's answer that are whole, without repeats, capped. Anything else in it is dropped. */
export function parseStatements(raw: Json | null | undefined, cap: number = MAX_STATEMENTS_PER_DOC): ExtractedStatement[] {
  if (!isJsonObject(raw ?? undefined) || !Array.isArray((raw as { statements?: Json }).statements)) return [];
  const seen = new Set<string>();
  const statements: ExtractedStatement[] = [];
  for (const item of (raw as { statements: Json[] }).statements) {
    if (!isJsonObject(item)) continue;
    const statement = { subject: text(item.subject), value: text(item.value), quote: text(item.quote) };
    if (!statement.subject || !statement.value || !statement.quote) continue;
    const key = `${factKeyOf(statement.subject)}=${statement.value.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    statements.push(statement);
    if (statements.length >= cap) break;
  }
  return statements;
}

/** Two statements the judge is asked about: one from the document just scanned, one already known. */
export interface StatementPair {
  fresh: StatementSide;
  known: StatementSide;
}

const describe = (side: StatementSide) =>
  `"${side.quote}" (document "${side.title || "Untitled"}", stated ${side.asOf.slice(0, 10)}${side.deprecated ? ", document marked deprecated" : ""}; subject: ${side.subject}; value: ${side.value})`;

/** What the model is asked, to rule on each pair. */
export function judgePrompt(pairs: readonly StatementPair[]): ModelMessage[] {
  return [
    {
      role: "system",
      content: [
        "You compare statements from a team's documents, in numbered pairs A and B.",
        "For each pair give one verdict:",
        "- agrees: both state the same thing about the same fact.",
        "- unrelated: they are about different facts, or the same fact at different times, places, environments or scopes, so both can be true.",
        "- supersedes: they are about the same fact with different values, and the later one replaces the earlier: the earlier document is marked deprecated, or the later statement is plainly a recorded decision or correction of the earlier.",
        "- conflicts: they are about the same fact with different values, and nothing says which one stands.",
        "When unsure between supersedes and conflicts, answer conflicts: a person will choose.",
        'Answer with JSON only: {"verdicts":[{"pair":1,"verdict":"..."}]} with one entry per pair.',
      ].join("\n"),
    },
    {
      role: "user",
      content: pairs.map((p, i) => `Pair ${i + 1}\nA: ${describe(p.fresh)}\nB: ${describe(p.known)}`).join("\n\n"),
    },
  ];
}

/**
 * The judge's verdicts, one per pair in order. A pair it skipped or answered
 * with a word that is not a verdict is `unrelated`: no flag is made from
 * an answer that was not given.
 */
export function parseVerdicts(raw: Json | null | undefined, pairs: number): Verdict[] {
  const verdicts: Verdict[] = Array.from({ length: pairs }, () => "unrelated");
  if (!isJsonObject(raw ?? undefined) || !Array.isArray((raw as { verdicts?: Json }).verdicts)) return verdicts;
  for (const item of (raw as { verdicts: Json[] }).verdicts) {
    if (!isJsonObject(item)) continue;
    const index = typeof item.pair === "number" ? item.pair - 1 : -1;
    const verdict = text(item.verdict);
    if (index < 0 || index >= pairs || !(VERDICTS as readonly string[]).includes(verdict)) continue;
    verdicts[index] = verdict as Verdict;
  }
  return verdicts;
}

const day = (iso: string) => iso.slice(0, 10);
const named = (side: StatementSide) => `"${side.title || "Untitled"}"`;
const sideEvidence = (side: StatementSide, role: EvidenceRole): EvidencePlan => ({ docId: side.docId, statementId: side.id, role, quote: side.quote });

/**
 * What a verdict on a pair turns into. `agrees` and `unrelated` make no
 * flag. A value that is the same after all is not a disagreement, whatever
 * the judge said. The flag is filed under the known statement's key, so every
 * document that restates the fact joins the same one.
 */
export function planFlag(pair: StatementPair, verdict: Verdict): FlagPlan | null {
  const { fresh, known } = pair;
  if (verdict === "agrees" || verdict === "unrelated" || sameValue(fresh.value, known.value)) return null;
  if (verdict === "conflicts") {
    return {
      kind: "conflict",
      factKey: known.factKey,
      how: `${named(fresh)} says ${fresh.value} (${day(fresh.asOf)}). ${named(known)} says ${known.value} (${day(known.asOf)}). Same fact, and neither document replaces the other.`,
      evidence: [sideEvidence(fresh, "side"), sideEvidence(known, "side")],
    };
  }
  const [older, newer] = Date.parse(fresh.asOf) >= Date.parse(known.asOf) ? [known, fresh] : [fresh, known];
  return {
    kind: "outdated",
    factKey: known.factKey,
    how: `${named(newer)} says ${newer.value} (${day(newer.asOf)}), which replaces what ${named(older)} said on ${day(older.asOf)}: ${older.value}.`,
    evidence: [sideEvidence(older, "outdated"), sideEvidence(newer, "cause")],
  };
}

/** Who a document's last meaningful change credits, in words. */
export function writerLine(writer: { author?: string; agents?: string[]; mixed?: boolean } | null): string {
  if (!writer) return "nobody on record";
  const agents = writer.agents ?? [];
  if (agents.length === 0) return writer.author || "a person";
  const names = agents.join(" and ");
  return writer.mixed ? `${writer.author || "a person"} with ${names}` : names;
}

/** The flag that says nobody has confirmed a document's current text. */
export function uncheckedPlan(docId: string, lastChange: string | null, writer: Parameters<typeof writerLine>[0]): FlagPlan {
  const when = lastChange ? ` on ${day(lastChange)}` : "";
  return {
    kind: "unchecked",
    factKey: `doc:${docId}`,
    how: `No person has confirmed this since its text last changed${when}. That change was written by ${writerLine(writer)}.`,
    evidence: [{ docId, statementId: null, role: "subject", quote: null }],
    stamp: lastChange ?? "",
  };
}

/**
 * The sides of a flag as one string: which document holds which statement. A
 * flag a person closed reopens only when this changes, so a re-scan of the
 * same text never brings back what was settled.
 */
export function evidenceSig(evidence: readonly { docId: string | null; role: string; quote: string | null }[], stamp: string = ""): string {
  const sides = evidence
    .map((e) => `${e.role}:${e.docId ?? ""}:${(e.quote ?? "").trim().toLowerCase()}`)
    .sort()
    .join("|");
  return stamp ? `${sides}@${stamp}` : sides;
}

/** One piece of evidence, with the title of the document it is in. */
export interface FlagEvidenceView {
  doc_id: string | null;
  title: string;
  role: EvidenceRole;
  quote: string | null;
}

/** A flag as the app and agents read it. */
export interface FlagView {
  id: string;
  vault_id: string;
  kind: FlagKind;
  status: FlagStatus;
  how: string;
  found_at: string;
  evidence: FlagEvidenceView[];
}

/** What a flag is called on the page. */
export const FLAG_LABELS: Record<FlagKind, string> = { conflict: "Conflict", outdated: "Outdated", unchecked: "Unchecked" };

/** The worst first: a conflict before an outdated passage before an unchecked document. */
export function flagRank(kind: FlagKind): number {
  return FLAG_KINDS.indexOf(kind);
}

/** A document Markbase flagged, with every kind of flag on it, the worst first. */
export interface FlaggedDoc {
  docId: string;
  title: string;
  kinds: FlagKind[];
}

/**
 * The documents a vault's flags are about, the worst flagged first, then by
 * title. A document is flagged by what is wrong with it: holding a side of a
 * conflict, being outdated, being unchecked. The document that made another
 * outdated is the cause, not the problem, so it is not flagged for it.
 */
export function flaggedDocs(flags: readonly FlagView[]): FlaggedDoc[] {
  const docs = new Map<string, FlaggedDoc>();
  for (const flag of flags) {
    for (const e of flag.evidence) {
      if (!e.doc_id || e.role === "cause") continue;
      const doc = docs.get(e.doc_id) ?? { docId: e.doc_id, title: e.title, kinds: [] };
      if (!doc.kinds.includes(flag.kind)) doc.kinds.push(flag.kind);
      docs.set(e.doc_id, doc);
    }
  }
  const worst = (d: FlaggedDoc) => Math.min(...d.kinds.map(flagRank));
  return [...docs.values()]
    .map((d) => ({ ...d, kinds: [...d.kinds].sort((a, b) => flagRank(a) - flagRank(b)) }))
    .sort((a, b) => worst(a) - worst(b) || a.title.localeCompare(b.title));
}

/**
 * What the agent is asked when a person presses "Fix with agent" on a flag:
 * the flag in words, every side quoted from its document, and what to do.
 * `docId` is the document the person was reading.
 */
export function flagFixPrompt(flag: FlagView, docId: string): string {
  const name = (e: FlagEvidenceView) => `"${e.title || "Untitled"}"${e.doc_id === docId ? " (the document I have open)" : ""}`;
  const quoted = flag.evidence.filter((e) => e.quote);
  const says = (role: EvidenceRole) => quoted.filter((e) => e.role === role).map((e) => `- ${name(e)} says: "${e.quote}"`);
  if (flag.kind === "outdated") {
    return [
      "Markbase flagged a passage in this vault as outdated.",
      flag.how,
      "",
      "Outdated:",
      ...says("outdated"),
      "Newer:",
      ...says("cause"),
      "",
      "Read both documents, then update the outdated passage so it agrees with the newer one. Change nothing else, and tell me what you changed.",
    ].join("\n");
  }
  return [
    "Markbase flagged a conflict between documents in this vault.",
    flag.how,
    "",
    ...says("side"),
    "",
    "Read these documents and work out which statement is right from the rest of the vault. Fix the document that is wrong and change nothing else, then tell me what you changed. If the vault does not settle it, ask me which is right before editing.",
  ].join("\n");
}

