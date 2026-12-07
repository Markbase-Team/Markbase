import { supabase } from "@markbase/server/supabase";
import type { EvidenceRole, FindingKind, FindingStatus, SignalSource } from "@markbase/shared/docs";

// Where the findings pipeline keeps what it knows (docs.signals,
// scan_cursors, claims, findings, finding_evidence): every read and write the
// scan makes, and nothing that decides anything. The scan (findings-scan.ts)
// is written against `FindingsStore`, so its rules are tested without a
// database; this file is the one that talks to Supabase.

export interface ChangedDoc {
  id: string;
  title: string;
  version: number;
  updated_at: string;
}

export interface NewSignal {
  vault_id: string;
  source: SignalSource;
  kind: string;
  external_id: string;
  at: string;
  actor: string;
  title: string | null;
  doc_id: string | null;
}

export interface StoredSignal extends NewSignal {
  id: string;
  attempts: number;
}

export type SignalState = "processed" | "skipped" | "failed" | "pending";

export interface NewClaim {
  vault_id: string;
  doc_id: string;
  fact_key: string;
  subject: string;
  value: string;
  quote: string;
  as_of: string;
}

export interface StoredClaim extends NewClaim {
  id: string;
}

export interface StoredFinding {
  id: string;
  vault_id: string;
  kind: FindingKind;
  fact_key: string;
  how: string;
  status: FindingStatus;
  evidence_sig: string;
  found_at: string;
}

export interface NewEvidence {
  finding_id: string;
  doc_id: string;
  claim_id: string | null;
  role: EvidenceRole;
  quote: string | null;
}

export interface StoredEvidence extends NewEvidence {
  id: string;
}

export interface FindingsStore {
  /** Every vault there is, the one scanned longest ago first. */
  vaultsToScan(source: SignalSource): Promise<string[]>;
  /** Take the vault for a scan until `until`. False: another scan holds it. */
  lock(vaultId: string, source: SignalSource, now: string, until: string): Promise<boolean>;
  /** Let the vault go, recording where the source got to and what went wrong, if anything. */
  unlock(vaultId: string, source: SignalSource, now: string, cursor: string | null, error: string | null): Promise<void>;
  cursorOf(vaultId: string, source: SignalSource): Promise<string | null>;
  /** The vault's live documents changed after `after`, oldest change first. */
  changedDocs(vaultId: string, after: string | null, limit: number): Promise<ChangedDoc[]>;
  /** Keep the signals, skipping any already kept. */
  addSignals(signals: readonly NewSignal[]): Promise<void>;
  /** The vault's signals still to process, the newest first: recent work is labelled first. */
  pendingSignals(vaultId: string, limit: number): Promise<StoredSignal[]>;
  /** The meaning the document had when it was last scanned; null: never. */
  lastMeaning(docId: string): Promise<string | null>;
  finishSignal(id: string, state: SignalState, now: string, patch: { meaning?: string; error?: string | null; attempts?: number }): Promise<void>;
  retireClaims(docId: string, now: string): Promise<void>;
  addClaims(claims: readonly NewClaim[]): Promise<StoredClaim[]>;
  /** Live claims in the vault's other documents that may be about the same fact. */
  relatedClaims(claim: StoredClaim, limit: number): Promise<StoredClaim[]>;
  setFactKey(claimId: string, factKey: string): Promise<void>;
  findFinding(vaultId: string, kind: FindingKind, factKey: string): Promise<StoredFinding | null>;
  insertFinding(finding: { vault_id: string; kind: FindingKind; fact_key: string; how: string; evidence_sig: string }): Promise<StoredFinding>;
  updateFinding(id: string, patch: Partial<Pick<StoredFinding, "how" | "status" | "evidence_sig">> & { resolved_by?: string | null; resolved_at?: string | null; resolution?: { auto: true; reason: string } | { by: string; note: string | null } | null; updated_at: string }): Promise<void>;
  listEvidence(findingId: string): Promise<StoredEvidence[]>;
  addEvidence(rows: readonly NewEvidence[]): Promise<void>;
  /** Take a document's evidence off a finding. */
  removeEvidence(findingId: string, docId: string): Promise<void>;
  /** The open conflict and outdated findings a document has evidence on. */
  openFindingsOnDoc(docId: string): Promise<StoredFinding[]>;
}

const db = () => supabase.schema("docs");
const SIGNAL_COLUMNS = "id, vault_id, source, kind, external_id, at, actor, title, doc_id, attempts";
const CLAIM_COLUMNS = "id, vault_id, doc_id, fact_key, subject, value, quote, as_of";
const FINDING_COLUMNS = "id, vault_id, kind, fact_key, how, status, evidence_sig, found_at";
const EVIDENCE_COLUMNS = "id, finding_id, doc_id, claim_id, role, quote";

/** A failed call says which one it was: the scan's errors are read in a log, far from here. */
function must<T>(what: string, result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(`Couldn't ${what}: ${result.error.message}`);
  return result.data;
}

/** The words of a subject as a full-text query that matches any of them. */
export function anyWordQuery(subject: string): string {
  return [...new Set(subject.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].join(" | ");
}

export const findingsStore: FindingsStore = {
  async vaultsToScan(source) {
    const vaults = must("list the vaults", await db().from("vaults").select("id").order("created_at", { ascending: true })) as { id: string }[] | null;
    const runs = must("read the scan cursors", await db().from("scan_cursors").select("vault_id, last_run_at").eq("source", source)) as
      | { vault_id: string; last_run_at: string | null }[]
      | null;
    const last = new Map((runs ?? []).map((r) => [r.vault_id, r.last_run_at ?? ""]));
    return (vaults ?? []).map((v) => v.id).sort((a, b) => (last.get(a) ?? "").localeCompare(last.get(b) ?? ""));
  },

  async lock(vaultId, source, now, until) {
    // The row first, so there is something to take; then take it only if
    // nobody holds it. Two scans racing here: one update matches, one doesn't.
    must("start the scan cursor", await db().from("scan_cursors").upsert({ vault_id: vaultId, source }, { onConflict: "vault_id,source", ignoreDuplicates: true }));
    const taken = must(
      "take the vault for a scan",
      await db()
        .from("scan_cursors")
        .update({ locked_until: until })
        .eq("vault_id", vaultId)
        .eq("source", source)
        .or(`locked_until.is.null,locked_until.lt.${now}`)
        .select("vault_id"),
    ) as { vault_id: string }[] | null;
    return (taken ?? []).length > 0;
  },

  async unlock(vaultId, source, now, cursor, error) {
    const patch: { locked_until: null; last_run_at: string; last_error: string | null; cursor?: string } = { locked_until: null, last_run_at: now, last_error: error };
    if (cursor !== null) patch.cursor = cursor;
    must("let the vault go", await db().from("scan_cursors").update(patch).eq("vault_id", vaultId).eq("source", source));
  },

  async cursorOf(vaultId, source) {
    const row = must("read the scan cursor", await db().from("scan_cursors").select("cursor").eq("vault_id", vaultId).eq("source", source).maybeSingle()) as { cursor: string | null } | null;
    return row?.cursor ?? null;
  },

  async changedDocs(vaultId, after, limit) {
    let query = db().from("documents").select("id, title, version, updated_at").eq("vault_id", vaultId).is("deleted_at", null);
    if (after !== null) query = query.gt("updated_at", after);
    return (must("list the changed documents", await query.order("updated_at", { ascending: true }).limit(limit)) ?? []) as ChangedDoc[];
  },

  async addSignals(signals) {
    if (signals.length === 0) return;
    must("keep the signals", await db().from("signals").upsert([...signals], { onConflict: "vault_id,source,external_id", ignoreDuplicates: true }));
  },

  async pendingSignals(vaultId, limit) {
    return (must(
      "read the pending signals",
      await db().from("signals").select(SIGNAL_COLUMNS).eq("vault_id", vaultId).eq("state", "pending").order("at", { ascending: false }).limit(limit),
    ) ?? []) as StoredSignal[];
  },

  async lastMeaning(docId) {
    const rows = must(
      "read the document's last scan",
      await db().from("signals").select("refs").eq("doc_id", docId).in("state", ["processed", "skipped"]).order("processed_at", { ascending: false }).limit(1),
    ) as { refs: { meaning?: string } | null }[] | null;
    return rows?.[0]?.refs?.meaning ?? null;
  },

  async finishSignal(id, state, now, patch) {
    const row: { state: SignalState; processed_at: string | null; last_error: string | null; refs?: { meaning: string }; attempts?: number } = {
      state,
      processed_at: state === "pending" ? null : now,
      last_error: patch.error ?? null,
    };
    if (patch.meaning !== undefined) row.refs = { meaning: patch.meaning };
    if (patch.attempts !== undefined) row.attempts = patch.attempts;
    must("finish the signal", await db().from("signals").update(row).eq("id", id));
  },

  async retireClaims(docId, now) {
    must("retire the document's claims", await db().from("claims").update({ retired_at: now }).eq("doc_id", docId).is("retired_at", null));
  },

  async addClaims(claims) {
    if (claims.length === 0) return [];
    return (must("keep the claims", await db().from("claims").insert([...claims]).select(CLAIM_COLUMNS)) ?? []) as StoredClaim[];
  },

  async relatedClaims(claim, limit) {
    const live = () => db().from("claims").select(CLAIM_COLUMNS).eq("vault_id", claim.vault_id).is("retired_at", null).neq("doc_id", claim.doc_id);
    const sameKey = (must("read the claims with the same key", await live().eq("fact_key", claim.fact_key).limit(limit)) ?? []) as StoredClaim[];
    const words = anyWordQuery(claim.subject);
    const sameWords = words
      ? ((must("search the claims", await live().textSearch("subject", words, { config: "simple" }).limit(limit)) ?? []) as StoredClaim[])
      : [];
    const seen = new Set<string>();
    return [...sameKey, ...sameWords].filter((c) => !seen.has(c.id) && seen.add(c.id)).slice(0, limit);
  },

  async setFactKey(claimId, factKey) {
    must("set the claim's key", await db().from("claims").update({ fact_key: factKey }).eq("id", claimId));
  },

  async findFinding(vaultId, kind, factKey) {
    return (must(
      "read the finding",
      await db().from("findings").select(FINDING_COLUMNS).eq("vault_id", vaultId).eq("kind", kind).eq("fact_key", factKey).maybeSingle(),
    ) ?? null) as StoredFinding | null;
  },

  async insertFinding(finding) {
    return must("keep the finding", await db().from("findings").insert(finding).select(FINDING_COLUMNS).single()) as StoredFinding;
  },

  async updateFinding(id, patch) {
    must("update the finding", await db().from("findings").update(patch).eq("id", id));
  },

  async listEvidence(findingId) {
    return (must("read the finding's evidence", await db().from("finding_evidence").select(EVIDENCE_COLUMNS).eq("finding_id", findingId).order("created_at", { ascending: true })) ??
      []) as StoredEvidence[];
  },

  async addEvidence(rows) {
    if (rows.length === 0) return;
    must("keep the evidence", await db().from("finding_evidence").insert([...rows]));
  },

  async removeEvidence(findingId, docId) {
    must("remove the evidence", await db().from("finding_evidence").delete().eq("finding_id", findingId).eq("doc_id", docId));
  },

  async openFindingsOnDoc(docId) {
    const evidence = must("read the document's evidence", await db().from("finding_evidence").select("finding_id").eq("doc_id", docId)) as { finding_id: string }[] | null;
    const ids = [...new Set((evidence ?? []).map((e) => e.finding_id))];
    if (ids.length === 0) return [];
    return (must(
      "read the document's findings",
      await db().from("findings").select(FINDING_COLUMNS).in("id", ids).eq("status", "open").in("kind", ["conflict", "outdated"]),
    ) ?? []) as StoredFinding[];
  },
};
