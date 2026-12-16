import { createHash } from "node:crypto";
import {
  MAX_PAIRS,
  chunksOf,
  docStatus,
  evidenceSig,
  extractionPrompt,
  factKeyOf,
  judgePrompt,
  lastMeaningfulChange,
  meaningOf,
  parseStatements,
  parseVerdicts,
  planFlag,
  uncheckedPlan,
  type StatementPair,
  type StatementSide,
  type Confirmation,
  type ExtractedStatement,
  type FlagPlan,
  type ModelMessage,
  type SignalSource,
  type VersionText,
} from "@markbase/shared/docs";
import type { Json } from "@markbase/shared/json";
import type { DocFlagsStore, NewStatement, StoredStatement, StoredFlag, StoredSignal } from "./doc-flags-store";

// The hourly scan (docs/doc-flags-pipeline.md, milestone 1). For each vault:
// take in the documents that changed, then for each one read its statements, ask
// which of them disagree with what the vault's other documents say, and keep
// the answer as flags. Every rule is here; what it reads and writes comes
// in as `ScanDeps`, so the rules are tested without a database or a model.
//
// What the scan never does: edit a document, or write a flag with no
// evidence. It labels, and a person decides.

const SOURCE: SignalSource = "vault";

/** A document as the scan reads it. Null title and text: it is gone. */
export interface ScannedDoc {
  id: string;
  title: string;
  markdown: string;
  /** Oldest first; empty when the document has no history. */
  versions: VersionText[];
  /** Oldest first. */
  confirmations: Confirmation[];
}

export interface ScanDeps {
  store: DocFlagsStore;
  /** The document, or null when it was deleted since the signal was taken in. */
  readDoc(docId: string): Promise<ScannedDoc | null>;
  /**
   * Ask the model for JSON. Null: this question got no usable answer. Throws
   * ModelDown when the model cannot be asked at all.
   */
  ask(messages: ModelMessage[]): Promise<Json | null>;
  /** Milliseconds since the epoch. */
  now(): number;
}

export interface ScanLimits {
  /** The most changed documents taken in from one vault in one run. */
  intake: number;
  /** The most signals processed in one vault in one run. */
  signals: number;
  /** The most known statements a new statement is compared with. */
  related: number;
  /** How long a scan may hold a vault before another may take it, in milliseconds. */
  lockMs: number;
  /** How many times a signal is tried before it is given up on. */
  attempts: number;
  /** Stop starting new work after this time, in milliseconds since the epoch. */
  deadline: number;
}

export const DEFAULT_LIMITS: Omit<ScanLimits, "deadline"> = { intake: 500, signals: 20, related: 5, lockMs: 5 * 60_000, attempts: 3 };

/**
 * The model cannot be asked: its key is refused, or it cannot be reached. That
 * is nothing a document did, so the scan stops and leaves every signal as it
 * was, to be tried when the model is back. Without this a bad key would use up
 * every signal's tries in three runs and nothing would be read again.
 */
export class ModelDown extends Error {
  constructor(readonly why: "refused" | "unreachable") {
    super(why === "refused" ? "The model refused the key it was asked with." : "The model could not be reached.");
    this.name = "ModelDown";
  }
}

export interface VaultScanReport {
  vaultId: string;
  /** Another scan held the vault; nothing was done. */
  busy: boolean;
  /** Signals taken in. */
  taken: number;
  processed: number;
  /** Signals whose document's meaning had not changed, or was gone. */
  skipped: number;
  failed: number;
  /** Calls made to the model. */
  asked: number;
  /** Set when the scan stopped because the model could not be asked. */
  modelDown?: "refused" | "unreachable";
}

const iso = (ms: number) => new Date(ms).toISOString();
/** Why something failed, in words, whatever was thrown. */
const messageOf = (e: Error | string) => (e instanceof Error ? e.message : String(e));
const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 32);

/** Take in the vault's changed documents as signals. The new cursor: the newest change seen. */
async function intake(deps: ScanDeps, vaultId: string, limit: number): Promise<{ taken: number; cursor: string | null }> {
  const docs = await deps.store.changedDocs(vaultId, await deps.store.cursorOf(vaultId, SOURCE), limit);
  await deps.store.addSignals(
    docs.map((d) => ({
      vault_id: vaultId,
      source: SOURCE,
      kind: "doc.changed",
      external_id: `${d.id}@${d.version}`,
      at: d.updated_at,
      actor: "markbase",
      title: d.title,
      doc_id: d.id,
    })),
  );
  return { taken: docs.length, cursor: docs.at(-1)?.updated_at ?? null };
}

/**
 * Keep a flag as planned. One flag per fact: a document that joins an
 * existing one replaces its own evidence there and leaves the others'. A
 * flag a person closed stays closed while its sides are the same.
 */
export async function recordFlag(store: DocFlagsStore, vaultId: string, plan: FlagPlan, now: string): Promise<string> {
  const existing = await store.findFlag(vaultId, plan.kind, plan.factKey);
  if (!existing) {
    const made = await store.insertFlag({ vault_id: vaultId, kind: plan.kind, fact_key: plan.factKey, how: plan.how, evidence_sig: evidenceSig(plan.evidence, plan.stamp) });
    await store.addEvidence(plan.evidence.map((e) => ({ flag_id: made.id, doc_id: e.docId, statement_id: e.statementId, role: e.role, quote: e.quote })));
    return made.id;
  }
  const kept = (await store.listEvidence(existing.id)).filter((e) => !plan.evidence.some((p) => p.docId === e.doc_id));
  const sig = evidenceSig([...kept.map((e) => ({ docId: e.doc_id, role: e.role, quote: e.quote })), ...plan.evidence], plan.stamp);
  if (sig === existing.evidence_sig) return existing.id;
  for (const docId of new Set(plan.evidence.map((e) => e.docId))) await store.removeEvidence(existing.id, docId);
  await store.addEvidence(plan.evidence.map((e) => ({ flag_id: existing.id, doc_id: e.docId, statement_id: e.statementId, role: e.role, quote: e.quote })));
  await store.updateFlag(existing.id, { status: "open", how: plan.how, evidence_sig: sig, resolved_by: null, resolved_at: null, resolution: null, updated_at: now });
  return existing.id;
}

/** Close a flag the scan found no longer holds. */
async function settle(store: DocFlagsStore, flag: StoredFlag, reason: string, now: string): Promise<void> {
  await store.updateFlag(flag.id, { status: "resolved", resolved_by: "markbase", resolved_at: now, resolution: { auto: true, reason }, updated_at: now });
}

/**
 * A flag the document was part of and this scan did not find again: the
 * document no longer says what put it there. An outdated flag is over. A
 * conflict loses this document's side, and is over when fewer than two
 * documents are left on it.
 */
async function letGo(store: DocFlagsStore, flag: StoredFlag, docId: string, now: string): Promise<void> {
  await store.removeEvidence(flag.id, docId);
  if (flag.kind === "outdated") return settle(store, flag, "The document no longer says it.", now);
  const left = await store.listEvidence(flag.id);
  if (new Set(left.map((e) => e.doc_id)).size < 2) return settle(store, flag, "Only one document still states it.", now);
  await store.updateFlag(flag.id, { evidence_sig: evidenceSig(left.map((e) => ({ docId: e.doc_id, role: e.role, quote: e.quote }))), updated_at: now });
}

/** The unchecked flag: on while nobody has confirmed the current text, off once a person or an agent has. */
async function checkUnchecked(deps: ScanDeps, vaultId: string, doc: ScannedDoc, now: string): Promise<void> {
  const report = docStatus(doc.markdown, doc.versions, doc.confirmations, deps.now());
  const plan = uncheckedPlan(doc.id, report.last_meaningful_change, lastMeaningfulChange(doc.versions));
  if (report.trust === "unverified") {
    await recordFlag(deps.store, vaultId, plan, now);
    return;
  }
  const existing = await deps.store.findFlag(vaultId, "unchecked", plan.factKey);
  if (existing?.status === "open") await settle(deps.store, existing, "Its current text was confirmed.", now);
}

/** A stored statement as the judge and the flag need it. */
const sideOf = (statement: StoredStatement, title: string, deprecated: boolean): StatementSide => ({
  id: statement.id,
  docId: statement.doc_id,
  title,
  factKey: statement.fact_key,
  subject: statement.subject,
  value: statement.value,
  quote: statement.quote,
  asOf: statement.as_of,
  deprecated,
});

/** What became of one signal, and how many times the model was asked. */
type Outcome = { state: "processed" | "skipped"; asked: number; meaning?: string };

/** Scan one changed document. Throws when the model cannot be asked: the signal is tried again. */
async function scanDoc(deps: ScanDeps, signal: StoredSignal, docId: string, limits: ScanLimits): Promise<Outcome> {
  const { store } = deps;
  const now = iso(deps.now());
  const before = await store.openFlagsOnDoc(docId);
  const doc = await deps.readDoc(docId);
  if (!doc) {
    // Deleted since it was taken in: what it said no longer stands against anyone.
    await store.retireStatements(docId, now);
    for (const flag of before) await letGo(store, flag, docId, now);
    return { state: "skipped", asked: 0 };
  }

  const meaning = hash(meaningOf(doc.markdown));
  if ((await store.lastMeaning(docId)) === meaning) {
    // Re-wrapped or re-formatted: the same statements. A confirmation may still have come or gone.
    await checkUnchecked(deps, signal.vault_id, doc, now);
    return { state: "skipped", asked: 0, meaning };
  }

  let asked = 0;
  const extracted: ExtractedStatement[] = [];
  for (const chunk of chunksOf(doc.markdown)) {
    const answer = await deps.ask(extractionPrompt(doc.title, chunk));
    asked++;
    if (answer === null) throw new Error("The model did not answer when asked for the document's statements.");
    extracted.push(...parseStatements(answer));
  }
  const status = docStatus(doc.markdown, doc.versions, doc.confirmations, deps.now());
  const asOf = status.last_meaningful_change ?? signal.at;
  const rows: NewStatement[] = parseStatements({ statements: extracted }).map((c) => ({
    vault_id: signal.vault_id,
    doc_id: docId,
    fact_key: factKeyOf(c.subject),
    subject: c.subject,
    value: c.value,
    quote: c.quote,
    as_of: asOf,
  }));

  await store.retireStatements(docId, now);
  const statements = await store.addStatements(rows);

  // Each new statement against what the vault's other documents already say.
  const pairs: StatementPair[] = [];
  const titles = new Map<string, { title: string; deprecated: boolean }>();
  const about = async (id: string) => {
    if (!titles.has(id)) {
      const other = await deps.readDoc(id);
      titles.set(id, { title: other?.title ?? "", deprecated: other ? docStatus(other.markdown, [], [], deps.now()).fields.status === "deprecated" : false });
    }
    return titles.get(id)!;
  };
  const mine = { title: doc.title, deprecated: status.fields.status === "deprecated" };
  for (const statement of statements) {
    for (const known of await store.relatedStatements(statement, limits.related)) {
      if (pairs.length >= MAX_PAIRS) break;
      const theirs = await about(known.doc_id);
      pairs.push({ fresh: sideOf(statement, mine.title, mine.deprecated), known: sideOf(known, theirs.title, theirs.deprecated) });
    }
  }

  const found = new Set<string>();
  if (pairs.length > 0) {
    const answer = await deps.ask(judgePrompt(pairs));
    asked++;
    if (answer === null) throw new Error("The model did not answer when asked to compare the statements.");
    const verdicts = parseVerdicts(answer, pairs.length);
    for (const [i, pair] of pairs.entries()) {
      const verdict = verdicts[i];
      if (verdict === "unrelated") continue;
      // Same fact, whatever else: from here on the two share a key.
      await store.setFactKey(pair.fresh.id, pair.known.factKey);
      const plan = planFlag(pair, verdict);
      if (plan) found.add(await recordFlag(store, signal.vault_id, plan, now));
    }
  }

  for (const flag of before) if (!found.has(flag.id)) await letGo(store, flag, docId, now);
  await checkUnchecked(deps, signal.vault_id, doc, now);
  return { state: "processed", asked, meaning };
}

/**
 * One vault's scan: take it, take in what changed, process what is pending,
 * let it go. A signal that fails is tried again next time, up to the limit;
 * it never stops the ones after it. The model being down is not a signal
 * failing: the scan stops there and the signal keeps its tries.
 */
export async function scanVault(deps: ScanDeps, vaultId: string, limits: ScanLimits): Promise<VaultScanReport> {
  const { store } = deps;
  const report: VaultScanReport = { vaultId, busy: false, taken: 0, processed: 0, skipped: 0, failed: 0, asked: 0 };
  const started = deps.now();
  if (!(await store.lock(vaultId, SOURCE, iso(started), iso(started + limits.lockMs)))) return { ...report, busy: true };

  let cursor: string | null = null;
  let error: string | null = null;
  try {
    const took = await intake(deps, vaultId, limits.intake);
    report.taken = took.taken;
    cursor = took.cursor;
    for (const signal of await store.pendingSignals(vaultId, limits.signals)) {
      if (deps.now() >= limits.deadline) break;
      try {
        const outcome = signal.doc_id ? await scanDoc(deps, signal, signal.doc_id, limits) : ({ state: "skipped", asked: 0 } satisfies Outcome);
        report.asked += outcome.asked;
        report[outcome.state]++;
        await store.finishSignal(signal.id, outcome.state, iso(deps.now()), { meaning: outcome.meaning });
      } catch (e) {
        if (e instanceof ModelDown) {
          report.modelDown = e.why;
          break;
        }
        const attempts = signal.attempts + 1;
        const message = messageOf(e as Error | string);
        report.failed++;
        await store.finishSignal(signal.id, attempts >= limits.attempts ? "failed" : "pending", iso(deps.now()), { error: message, attempts });
      }
    }
  } catch (e) {
    error = messageOf(e as Error | string);
  }
  await store.unlock(vaultId, SOURCE, iso(deps.now()), cursor, error);
  if (error !== null) throw new Error(error);
  return report;
}

export interface ScanReport {
  vaults: VaultScanReport[];
  /** Vaults whose scan threw, with why. The others still ran. */
  errors: { vaultId: string; error: string }[];
  /** Vaults not reached before the run stopped. They are first next time. */
  left: number;
  /** Set when the run stopped because the model could not be asked. */
  modelDown?: "refused" | "unreachable";
}

/** Every vault, the one scanned longest ago first, until the deadline or until the model is down. */
export async function scanVaults(deps: ScanDeps, limits: ScanLimits): Promise<ScanReport> {
  const report: ScanReport = { vaults: [], errors: [], left: 0 };
  const vaults = await deps.store.vaultsToScan(SOURCE);
  for (const [i, vaultId] of vaults.entries()) {
    if (deps.now() >= limits.deadline) {
      report.left = vaults.length - i;
      break;
    }
    try {
      const vault = await scanVault(deps, vaultId, limits);
      report.vaults.push(vault);
      if (vault.modelDown) {
        report.modelDown = vault.modelDown;
        report.left = vaults.length - i - 1;
        break;
      }
    } catch (e) {
      report.errors.push({ vaultId, error: messageOf(e as Error | string) });
    }
  }
  return report;
}
