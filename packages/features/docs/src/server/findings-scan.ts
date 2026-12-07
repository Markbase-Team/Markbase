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
  parseClaims,
  parseVerdicts,
  planFinding,
  uncheckedPlan,
  type ClaimPair,
  type ClaimSide,
  type Confirmation,
  type ExtractedClaim,
  type FindingPlan,
  type ModelMessage,
  type SignalSource,
  type VersionText,
} from "@markbase/shared/docs";
import type { Json } from "@markbase/shared/json";
import type { FindingsStore, NewClaim, StoredClaim, StoredFinding, StoredSignal } from "./findings-store";

// The hourly scan (docs/findings-pipeline.md, milestone 1). For each vault:
// take in the documents that changed, then for each one read its claims, ask
// which of them disagree with what the vault's other documents say, and keep
// the answer as findings. Every rule is here; what it reads and writes comes
// in as `ScanDeps`, so the rules are tested without a database or a model.
//
// What the scan never does: edit a document, or write a finding with no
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
  store: FindingsStore;
  /** The document, or null when it was deleted since the signal was taken in. */
  readDoc(docId: string): Promise<ScannedDoc | null>;
  /** Ask the model for JSON. Null: it could not be asked, or did not answer in JSON. */
  ask(messages: ModelMessage[]): Promise<Json | null>;
  /** Milliseconds since the epoch. */
  now(): number;
}

export interface ScanLimits {
  /** The most changed documents taken in from one vault in one run. */
  intake: number;
  /** The most signals processed in one vault in one run. */
  signals: number;
  /** The most known claims a new claim is compared with. */
  related: number;
  /** How long a scan may hold a vault before another may take it, in milliseconds. */
  lockMs: number;
  /** How many times a signal is tried before it is given up on. */
  attempts: number;
  /** Stop starting new work after this time, in milliseconds since the epoch. */
  deadline: number;
}

export const DEFAULT_LIMITS: Omit<ScanLimits, "deadline"> = { intake: 500, signals: 20, related: 5, lockMs: 5 * 60_000, attempts: 3 };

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
 * Keep a finding as planned. One finding per fact: a document that joins an
 * existing one replaces its own evidence there and leaves the others'. A
 * finding a person closed stays closed while its sides are the same.
 */
export async function recordFinding(store: FindingsStore, vaultId: string, plan: FindingPlan, now: string): Promise<string> {
  const existing = await store.findFinding(vaultId, plan.kind, plan.factKey);
  if (!existing) {
    const made = await store.insertFinding({ vault_id: vaultId, kind: plan.kind, fact_key: plan.factKey, how: plan.how, evidence_sig: evidenceSig(plan.evidence, plan.stamp) });
    await store.addEvidence(plan.evidence.map((e) => ({ finding_id: made.id, doc_id: e.docId, claim_id: e.claimId, role: e.role, quote: e.quote })));
    return made.id;
  }
  const kept = (await store.listEvidence(existing.id)).filter((e) => !plan.evidence.some((p) => p.docId === e.doc_id));
  const sig = evidenceSig([...kept.map((e) => ({ docId: e.doc_id, role: e.role, quote: e.quote })), ...plan.evidence], plan.stamp);
  if (sig === existing.evidence_sig) return existing.id;
  for (const docId of new Set(plan.evidence.map((e) => e.docId))) await store.removeEvidence(existing.id, docId);
  await store.addEvidence(plan.evidence.map((e) => ({ finding_id: existing.id, doc_id: e.docId, claim_id: e.claimId, role: e.role, quote: e.quote })));
  await store.updateFinding(existing.id, { status: "open", how: plan.how, evidence_sig: sig, resolved_by: null, resolved_at: null, resolution: null, updated_at: now });
  return existing.id;
}

/** Close a finding the scan found no longer holds. */
async function settle(store: FindingsStore, finding: StoredFinding, reason: string, now: string): Promise<void> {
  await store.updateFinding(finding.id, { status: "resolved", resolved_by: "markbase", resolved_at: now, resolution: { auto: true, reason }, updated_at: now });
}

/**
 * A finding the document was part of and this scan did not find again: the
 * document no longer says what put it there. An outdated finding is over. A
 * conflict loses this document's side, and is over when fewer than two
 * documents are left on it.
 */
async function letGo(store: FindingsStore, finding: StoredFinding, docId: string, now: string): Promise<void> {
  await store.removeEvidence(finding.id, docId);
  if (finding.kind === "outdated") return settle(store, finding, "The document no longer says it.", now);
  const left = await store.listEvidence(finding.id);
  if (new Set(left.map((e) => e.doc_id)).size < 2) return settle(store, finding, "Only one document still states it.", now);
  await store.updateFinding(finding.id, { evidence_sig: evidenceSig(left.map((e) => ({ docId: e.doc_id, role: e.role, quote: e.quote }))), updated_at: now });
}

/** The unchecked finding: on while nobody has confirmed the current text, off once a person or an agent has. */
async function checkUnchecked(deps: ScanDeps, vaultId: string, doc: ScannedDoc, now: string): Promise<void> {
  const report = docStatus(doc.markdown, doc.versions, doc.confirmations, deps.now());
  const plan = uncheckedPlan(doc.id, report.last_meaningful_change, lastMeaningfulChange(doc.versions));
  if (report.trust === "unverified") {
    await recordFinding(deps.store, vaultId, plan, now);
    return;
  }
  const existing = await deps.store.findFinding(vaultId, "unchecked", plan.factKey);
  if (existing?.status === "open") await settle(deps.store, existing, "Its current text was confirmed.", now);
}

/** A stored claim as the judge and the finding need it. */
const sideOf = (claim: StoredClaim, title: string, deprecated: boolean): ClaimSide => ({
  id: claim.id,
  docId: claim.doc_id,
  title,
  factKey: claim.fact_key,
  subject: claim.subject,
  value: claim.value,
  quote: claim.quote,
  asOf: claim.as_of,
  deprecated,
});

/** What became of one signal, and how many times the model was asked. */
type Outcome = { state: "processed" | "skipped"; asked: number; meaning?: string };

/** Scan one changed document. Throws when the model cannot be asked: the signal is tried again. */
async function scanDoc(deps: ScanDeps, signal: StoredSignal, docId: string, limits: ScanLimits): Promise<Outcome> {
  const { store } = deps;
  const now = iso(deps.now());
  const before = await store.openFindingsOnDoc(docId);
  const doc = await deps.readDoc(docId);
  if (!doc) {
    // Deleted since it was taken in: what it said no longer stands against anyone.
    await store.retireClaims(docId, now);
    for (const finding of before) await letGo(store, finding, docId, now);
    return { state: "skipped", asked: 0 };
  }

  const meaning = hash(meaningOf(doc.markdown));
  if ((await store.lastMeaning(docId)) === meaning) {
    // Re-wrapped or re-formatted: the same claims. A confirmation may still have come or gone.
    await checkUnchecked(deps, signal.vault_id, doc, now);
    return { state: "skipped", asked: 0, meaning };
  }

  let asked = 0;
  const extracted: ExtractedClaim[] = [];
  for (const chunk of chunksOf(doc.markdown)) {
    const answer = await deps.ask(extractionPrompt(doc.title, chunk));
    asked++;
    if (answer === null) throw new Error("The model did not answer when asked for the document's claims.");
    extracted.push(...parseClaims(answer));
  }
  const status = docStatus(doc.markdown, doc.versions, doc.confirmations, deps.now());
  const asOf = status.last_meaningful_change ?? signal.at;
  const rows: NewClaim[] = parseClaims({ claims: extracted }).map((c) => ({
    vault_id: signal.vault_id,
    doc_id: docId,
    fact_key: factKeyOf(c.subject),
    subject: c.subject,
    value: c.value,
    quote: c.quote,
    as_of: asOf,
  }));

  await store.retireClaims(docId, now);
  const claims = await store.addClaims(rows);

  // Each new claim against what the vault's other documents already say.
  const pairs: ClaimPair[] = [];
  const titles = new Map<string, { title: string; deprecated: boolean }>();
  const about = async (id: string) => {
    if (!titles.has(id)) {
      const other = await deps.readDoc(id);
      titles.set(id, { title: other?.title ?? "", deprecated: other ? docStatus(other.markdown, [], [], deps.now()).fields.status === "deprecated" : false });
    }
    return titles.get(id)!;
  };
  const mine = { title: doc.title, deprecated: status.fields.status === "deprecated" };
  for (const claim of claims) {
    for (const known of await store.relatedClaims(claim, limits.related)) {
      if (pairs.length >= MAX_PAIRS) break;
      const theirs = await about(known.doc_id);
      pairs.push({ fresh: sideOf(claim, mine.title, mine.deprecated), known: sideOf(known, theirs.title, theirs.deprecated) });
    }
  }

  const found = new Set<string>();
  if (pairs.length > 0) {
    const answer = await deps.ask(judgePrompt(pairs));
    asked++;
    if (answer === null) throw new Error("The model did not answer when asked to compare the claims.");
    const verdicts = parseVerdicts(answer, pairs.length);
    for (const [i, pair] of pairs.entries()) {
      const verdict = verdicts[i];
      if (verdict === "unrelated") continue;
      // Same fact, whatever else: from here on the two share a key.
      await store.setFactKey(pair.fresh.id, pair.known.factKey);
      const plan = planFinding(pair, verdict);
      if (plan) found.add(await recordFinding(store, signal.vault_id, plan, now));
    }
  }

  for (const finding of before) if (!found.has(finding.id)) await letGo(store, finding, docId, now);
  await checkUnchecked(deps, signal.vault_id, doc, now);
  return { state: "processed", asked, meaning };
}

/**
 * One vault's scan: take it, take in what changed, process what is pending,
 * let it go. A signal that fails is tried again next time, up to the limit;
 * it never stops the ones after it.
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
  /** Vaults not reached before the deadline. They are first next time. */
  left: number;
}

/** Every vault, the one scanned longest ago first, until the deadline. */
export async function scanVaults(deps: ScanDeps, limits: ScanLimits): Promise<ScanReport> {
  const report: ScanReport = { vaults: [], errors: [], left: 0 };
  const vaults = await deps.store.vaultsToScan(SOURCE);
  for (const [i, vaultId] of vaults.entries()) {
    if (deps.now() >= limits.deadline) {
      report.left = vaults.length - i;
      break;
    }
    try {
      report.vaults.push(await scanVault(deps, vaultId, limits));
    } catch (e) {
      report.errors.push({ vaultId, error: messageOf(e as Error | string) });
    }
  }
  return report;
}
