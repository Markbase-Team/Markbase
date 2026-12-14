import type { SignalSource } from "@markbase/shared/docs";
import type {
  ChangedDoc,
  DocFlagsStore,
  NewStatement,
  NewEvidence,
  NewSignal,
  SignalState,
  StoredStatement,
  StoredEvidence,
  StoredFlag,
  StoredSignal,
} from "../../src/server/doc-flags-store";

// The flags store held in memory, behaving as the tables do: signals are
// kept once per source id, a statement is live until retired, one flag per
// (vault, kind, fact). What a scan test checks is what ends up in here.

export interface MemoryDoc extends ChangedDoc {
  vault_id: string;
}

type SignalRow = StoredSignal & { state: SignalState; meaning: string | null; processed_at: string | null; last_error: string | null };
type StatementRow = StoredStatement & { retired_at: string | null };
type FlagRow = StoredFlag & { resolved_by?: string | null; resolution?: { auto: true; reason: string } | { by: string; note: string | null } | null };

export function memoryDocFlagsStore() {
  let n = 0;
  const id = (prefix: string) => `${prefix}${++n}`;
  const state = {
    vaults: [] as string[],
    docs: [] as MemoryDoc[],
    cursors: new Map<string, { cursor: string | null; last_run_at: string | null; last_error: string | null; locked_until: string | null }>(),
    signals: [] as SignalRow[],
    statements: [] as StatementRow[],
    flags: [] as FlagRow[],
    evidence: [] as StoredEvidence[],
  };
  const cursorKey = (vaultId: string, source: SignalSource) => `${vaultId}/${source}`;
  const cursorRow = (vaultId: string, source: SignalSource) => {
    const key = cursorKey(vaultId, source);
    if (!state.cursors.has(key)) state.cursors.set(key, { cursor: null, last_run_at: null, last_error: null, locked_until: null });
    return state.cursors.get(key)!;
  };
  const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);

  const store: DocFlagsStore = {
    async vaultsToScan(source) {
      return [...state.vaults].sort((a, b) => (cursorRow(a, source).last_run_at ?? "").localeCompare(cursorRow(b, source).last_run_at ?? ""));
    },
    async lock(vaultId, source, now, until) {
      const row = cursorRow(vaultId, source);
      if (row.locked_until !== null && row.locked_until >= now) return false;
      row.locked_until = until;
      return true;
    },
    async unlock(vaultId, source, now, cursor, error) {
      const row = cursorRow(vaultId, source);
      row.locked_until = null;
      row.last_run_at = now;
      row.last_error = error;
      if (cursor !== null) row.cursor = cursor;
    },
    async cursorOf(vaultId, source) {
      return cursorRow(vaultId, source).cursor;
    },
    async changedDocs(vaultId, after, limit) {
      return state.docs
        .filter((d) => d.vault_id === vaultId && (after === null || d.updated_at > after))
        .sort((a, b) => a.updated_at.localeCompare(b.updated_at))
        .slice(0, limit)
        .map(({ id: docId, title, version, updated_at }) => ({ id: docId, title, version, updated_at }));
    },
    async addSignals(signals: readonly NewSignal[]) {
      for (const s of signals) {
        if (state.signals.some((k) => k.vault_id === s.vault_id && k.source === s.source && k.external_id === s.external_id)) continue;
        state.signals.push({ ...s, id: id("s"), attempts: 0, state: "pending", meaning: null, processed_at: null, last_error: null });
      }
    },
    async pendingSignals(vaultId, limit) {
      return state.signals
        .filter((s) => s.vault_id === vaultId && s.state === "pending")
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, limit);
    },
    async lastMeaning(docId) {
      const done = state.signals.filter((s) => s.doc_id === docId && (s.state === "processed" || s.state === "skipped") && s.meaning !== null);
      return done.sort((a, b) => (b.processed_at ?? "").localeCompare(a.processed_at ?? ""))[0]?.meaning ?? null;
    },
    async finishSignal(signalId, next, now, patch) {
      const row = state.signals.find((s) => s.id === signalId)!;
      row.state = next;
      row.processed_at = next === "pending" ? null : now;
      row.last_error = patch.error ?? null;
      if (patch.meaning !== undefined) row.meaning = patch.meaning;
      if (patch.attempts !== undefined) row.attempts = patch.attempts;
    },
    async retireStatements(docId, now) {
      for (const c of state.statements) if (c.doc_id === docId && c.retired_at === null) c.retired_at = now;
    },
    async addStatements(statements: readonly NewStatement[]) {
      const rows = statements.map((c) => ({ ...c, id: id("c"), retired_at: null }));
      state.statements.push(...rows);
      return rows.map(({ retired_at: _retired, ...statement }) => statement);
    },
    async relatedStatements(statement, limit) {
      const mine = words(statement.subject);
      return state.statements
        .filter((c) => c.vault_id === statement.vault_id && c.retired_at === null && c.doc_id !== statement.doc_id)
        .filter((c) => c.fact_key === statement.fact_key || [...words(c.subject)].some((w) => mine.has(w)))
        .slice(0, limit)
        .map(({ retired_at: _retired, ...rest }) => rest);
    },
    async setFactKey(statementId, factKey) {
      state.statements.find((c) => c.id === statementId)!.fact_key = factKey;
    },
    async findFlag(vaultId, kind, factKey) {
      return state.flags.find((f) => f.vault_id === vaultId && f.kind === kind && f.fact_key === factKey) ?? null;
    },
    async insertFlag(flag) {
      const row: FlagRow = { ...flag, id: id("f"), status: "open", found_at: "2026-12-07T00:00:00.000Z" };
      state.flags.push(row);
      return row;
    },
    async updateFlag(flagId, patch) {
      const { updated_at: _updated, resolved_at: _at, ...rest } = patch;
      Object.assign(state.flags.find((f) => f.id === flagId)!, rest);
    },
    async listEvidence(flagId) {
      return state.evidence.filter((e) => e.flag_id === flagId);
    },
    async addEvidence(rows: readonly NewEvidence[]) {
      state.evidence.push(...rows.map((r) => ({ ...r, id: id("e") })));
    },
    async removeEvidence(flagId, docId) {
      state.evidence = state.evidence.filter((e) => !(e.flag_id === flagId && e.doc_id === docId));
    },
    async openFlagsOnDoc(docId) {
      const ids = new Set(state.evidence.filter((e) => e.doc_id === docId).map((e) => e.flag_id));
      return state.flags.filter((f) => ids.has(f.id) && f.status === "open" && f.kind !== "unchecked");
    },
  };
  return { store, state };
}
