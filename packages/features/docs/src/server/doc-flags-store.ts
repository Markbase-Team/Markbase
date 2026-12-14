import { supabase } from "@markbase/server/supabase";
import type { EvidenceRole, FlagKind, FlagStatus, SignalSource } from "@markbase/shared/docs";

// Where the flags pipeline keeps what it knows (docs.signals,
// scan_cursors, claims, flags, doc_flag_evidence): every read and write the
// scan makes, and nothing that decides anything. The claims table holds
// statements; it keeps its old name until a later release renames it. The scan (doc-flags-scan.ts)
// is written against `DocFlagsStore`, so its rules are tested without a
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

export interface NewStatement {
  vault_id: string;
  doc_id: string;
  fact_key: string;
  subject: string;
  value: string;
  quote: string;
  as_of: string;
}

export interface StoredStatement extends NewStatement {
  id: string;
}

export interface StoredFlag {
  id: string;
  vault_id: string;
  kind: FlagKind;
  fact_key: string;
  how: string;
  status: FlagStatus;
  evidence_sig: string;
  found_at: string;
}

export interface NewEvidence {
  flag_id: string;
  doc_id: string;
  claim_id: string | null;
  role: EvidenceRole;
  quote: string | null;
}

export interface StoredEvidence extends NewEvidence {
  id: string;
}

export interface DocFlagsStore {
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
  retireStatements(docId: string, now: string): Promise<void>;
  addStatements(statements: readonly NewStatement[]): Promise<StoredStatement[]>;
  /** Live statements in the vault's other documents that may be about the same fact. */
  relatedStatements(statement: StoredStatement, limit: number): Promise<StoredStatement[]>;
  setFactKey(statementId: string, factKey: string): Promise<void>;
  findFlag(vaultId: string, kind: FlagKind, factKey: string): Promise<StoredFlag | null>;
  insertFlag(flag: { vault_id: string; kind: FlagKind; fact_key: string; how: string; evidence_sig: string }): Promise<StoredFlag>;
  updateFlag(id: string, patch: Partial<Pick<StoredFlag, "how" | "status" | "evidence_sig">> & { resolved_by?: string | null; resolved_at?: string | null; resolution?: { auto: true; reason: string } | { by: string; note: string | null } | null; updated_at: string }): Promise<void>;
  listEvidence(flagId: string): Promise<StoredEvidence[]>;
  addEvidence(rows: readonly NewEvidence[]): Promise<void>;
  /** Take a document's evidence off a flag. */
  removeEvidence(flagId: string, docId: string): Promise<void>;
  /** The open conflict and outdated flags a document has evidence on. */
  openFlagsOnDoc(docId: string): Promise<StoredFlag[]>;
}

const db = () => supabase.schema("docs");
const SIGNAL_COLUMNS = "id, vault_id, source, kind, external_id, at, actor, title, doc_id, attempts";
const STATEMENT_COLUMNS = "id, vault_id, doc_id, fact_key, subject, value, quote, as_of";
const FLAG_COLUMNS = "id, vault_id, kind, fact_key, how, status, evidence_sig, found_at";
const EVIDENCE_COLUMNS = "id, flag_id, doc_id, claim_id, role, quote";

/** A failed call says which one it was: the scan's errors are read in a log, far from here. */
type DocRef = { id: string; title: string };

function must<T>(what: string, result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(`Couldn't ${what}: ${result.error.message}`);
  return result.data;
}

/** The words of a subject as a full-text query that matches any of them. */
export function anyWordQuery(subject: string): string {
  return [...new Set(subject.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].join(" | ");
}

export const docFlagsStore: DocFlagsStore = {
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

  // A document changes in two places: its row (created, renamed, moved) and
  // its snapshot, which is where every edit lands and where the version
  // counts. Reading the row alone missed every edit after the first scan.
  async changedDocs(vaultId, after, limit) {
    let rows = db().from("documents").select("id, title, updated_at").eq("vault_id", vaultId).is("deleted_at", null);
    let edits = db().from("doc_crdt").select("version, updated_at, documents!inner(id, title)").eq("documents.vault_id", vaultId).is("documents.deleted_at", null);
    if (after !== null) {
      rows = rows.gt("updated_at", after);
      edits = edits.gt("updated_at", after);
    }
    const [rowList, editList] = await Promise.all([rows.order("updated_at", { ascending: true }).limit(limit), edits.order("updated_at", { ascending: true }).limit(limit)]);
    const docRows = (must("list the changed documents", rowList) ?? []) as { id: string; title: string; updated_at: string }[];
    const editRows = (must("list the edited documents", editList) ?? []) as { version: number; updated_at: string; documents: DocRef | DocRef[] }[];
    const changed = new Map<string, ChangedDoc>();
    for (const d of docRows) changed.set(d.id, { id: d.id, title: d.title, version: 0, updated_at: d.updated_at });
    for (const e of editRows) {
      // One document per snapshot; the client's types say a list, the API answers with the one.
      const doc = Array.isArray(e.documents) ? e.documents[0] : e.documents;
      const row = changed.get(doc.id);
      const updated_at = row && row.updated_at > e.updated_at ? row.updated_at : e.updated_at;
      changed.set(doc.id, { id: doc.id, title: doc.title, version: Number(e.version), updated_at });
    }
    // A list cut short at the limit has more after its last row: take nothing
    // newer than that, so the cursor never steps past a change not yet read.
    const reach = [docRows, editRows].flatMap((list) => (list.length === limit ? [list[list.length - 1].updated_at] : [])).sort()[0];
    return [...changed.values()]
      .filter((d) => reach === undefined || d.updated_at <= reach)
      .sort((x, y) => x.updated_at.localeCompare(y.updated_at))
      .slice(0, limit);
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

  async retireStatements(docId, now) {
    must("retire the document's statements", await db().from("claims").update({ retired_at: now }).eq("doc_id", docId).is("retired_at", null));
  },

  async addStatements(statements) {
    if (statements.length === 0) return [];
    return (must("keep the statements", await db().from("claims").insert([...statements]).select(STATEMENT_COLUMNS)) ?? []) as StoredStatement[];
  },

  async relatedStatements(statement, limit) {
    const live = () => db().from("claims").select(STATEMENT_COLUMNS).eq("vault_id", statement.vault_id).is("retired_at", null).neq("doc_id", statement.doc_id);
    const sameKey = (must("read the statements with the same key", await live().eq("fact_key", statement.fact_key).limit(limit)) ?? []) as StoredStatement[];
    const words = anyWordQuery(statement.subject);
    const sameWords = words
      ? ((must("search the statements", await live().textSearch("subject", words, { config: "simple" }).limit(limit)) ?? []) as StoredStatement[])
      : [];
    const seen = new Set<string>();
    return [...sameKey, ...sameWords].filter((c) => !seen.has(c.id) && seen.add(c.id)).slice(0, limit);
  },

  async setFactKey(statementId, factKey) {
    must("set the statement's key", await db().from("claims").update({ fact_key: factKey }).eq("id", statementId));
  },

  async findFlag(vaultId, kind, factKey) {
    return (must(
      "read the flag",
      await db().from("doc_flags").select(FLAG_COLUMNS).eq("vault_id", vaultId).eq("kind", kind).eq("fact_key", factKey).maybeSingle(),
    ) ?? null) as StoredFlag | null;
  },

  async insertFlag(flag) {
    return must("keep the flag", await db().from("doc_flags").insert(flag).select(FLAG_COLUMNS).single()) as StoredFlag;
  },

  async updateFlag(id, patch) {
    must("update the flag", await db().from("doc_flags").update(patch).eq("id", id));
  },

  async listEvidence(flagId) {
    return (must("read the flag's evidence", await db().from("doc_flag_evidence").select(EVIDENCE_COLUMNS).eq("flag_id", flagId).order("created_at", { ascending: true })) ??
      []) as StoredEvidence[];
  },

  async addEvidence(rows) {
    if (rows.length === 0) return;
    must("keep the evidence", await db().from("doc_flag_evidence").insert([...rows]));
  },

  async removeEvidence(flagId, docId) {
    must("remove the evidence", await db().from("doc_flag_evidence").delete().eq("flag_id", flagId).eq("doc_id", docId));
  },

  async openFlagsOnDoc(docId) {
    const evidence = must("read the document's evidence", await db().from("doc_flag_evidence").select("flag_id").eq("doc_id", docId)) as { flag_id: string }[] | null;
    const ids = [...new Set((evidence ?? []).map((e) => e.flag_id))];
    if (ids.length === 0) return [];
    return (must(
      "read the document's flags",
      await db().from("doc_flags").select(FLAG_COLUMNS).in("id", ids).eq("status", "open").in("kind", ["conflict", "outdated"]),
    ) ?? []) as StoredFlag[];
  },
};
