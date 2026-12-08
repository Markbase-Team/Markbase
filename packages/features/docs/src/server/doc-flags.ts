import { chatJson } from "@markbase/server/llm";
import { supabase } from "@markbase/server/supabase";
import { getMarkdown, listVersions, versionContents, type EvidenceRole, type FlagKind, type FlagStatus, type VersionText } from "@markbase/shared/docs";
import type { Json } from "@markbase/shared/json";
import type * as Y from "yjs";
import { listConfirmations } from "./confirmations";
import { readDocCrdt } from "./doc-crdt";
import { getDocument } from "./documents";
import { DEFAULT_LIMITS, scanVaults, type ScanDeps, type ScanReport, type ScannedDoc } from "./doc-flags-scan";
import { docFlagsStore } from "./doc-flags-store";

// Flags as the rest of the documents feature uses them: the hourly scan
// with its real parts plugged in, what a vault's and a document's flags
// are, and the two things a person can do to one (confirm the document, or
// say a flag is not one). The rules are in doc-flags-scan.ts.

/** The document's markdown and every version, oldest first, with who each credits. */
export function textAndHistory(doc: Y.Doc): { markdown: string; versions: VersionText[] } {
  const contents = versionContents(doc);
  return {
    markdown: getMarkdown(doc),
    versions: listVersions(doc).map((v, i) => ({ at: v.at, content: contents[i], author: v.author, agents: v.agents, mixed: v.mixed })),
  };
}

/** A document as the scan reads it: its live text and history, and who confirmed it. Null: deleted. */
export async function readDocForScan(docId: string): Promise<ScannedDoc | null> {
  const row = await getDocument(docId);
  if (!row) return null;
  const [{ markdown, versions }, confirmations] = await Promise.all([readDocCrdt(docId, row.content, textAndHistory), listConfirmations(docId)]);
  return { id: docId, title: row.title, markdown, versions, confirmations: confirmations.map((c) => ({ by: c.by, at: c.at })) };
}

/** How long one run works before it stops starting new things: under the route's 300 seconds. */
const RUN_MS = 240_000;

const scanDeps = (): ScanDeps => ({
  store: docFlagsStore,
  readDoc: readDocForScan,
  ask: (messages) => chatJson<Json>(messages),
  now: () => Date.now(),
});

/** The hourly scan: every vault, the one scanned longest ago first, until time is up. */
export async function runDocFlagsScan(): Promise<ScanReport> {
  return scanVaults(scanDeps(), { ...DEFAULT_LIMITS, deadline: Date.now() + RUN_MS });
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

const db = () => supabase.schema("docs");
const VIEW_COLUMNS = "id, vault_id, kind, status, how, found_at";

type FlagRow = Omit<FlagView, "evidence">;
type EvidenceRow = { flag_id: string; doc_id: string | null; role: EvidenceRole; quote: string | null };

/** The flags with their evidence and the titles of the documents it is in. */
async function withEvidence(flags: FlagRow[]): Promise<FlagView[]> {
  if (flags.length === 0) return [];
  const evidence = await db()
    .from("doc_flag_evidence")
    .select("flag_id, doc_id, role, quote")
    .in("flag_id", flags.map((f) => f.id))
    .order("created_at", { ascending: true });
  if (evidence.error) throw new Error(`Couldn't read the flags' evidence: ${evidence.error.message}`);
  const rows = (evidence.data ?? []) as EvidenceRow[];
  const docIds = [...new Set(rows.flatMap((e) => (e.doc_id ? [e.doc_id] : [])))];
  const docs = docIds.length ? await db().from("documents").select("id, title").in("id", docIds) : { data: [], error: null };
  if (docs.error) throw new Error(`Couldn't read the documents the flags are about: ${docs.error.message}`);
  const titles = new Map(((docs.data ?? []) as { id: string; title: string }[]).map((d) => [d.id, d.title]));
  return flags.map((f) => ({
    ...f,
    evidence: rows.filter((e) => e.flag_id === f.id).map((e) => ({ doc_id: e.doc_id, title: (e.doc_id && titles.get(e.doc_id)) || "", role: e.role, quote: e.quote })),
  }));
}

/** A vault's open flags, the newest first. */
export async function listVaultFlags(vaultId: string): Promise<FlagView[]> {
  const { data, error } = await db().from("doc_flags").select(VIEW_COLUMNS).eq("vault_id", vaultId).eq("status", "open").order("found_at", { ascending: false });
  if (error) throw new Error(`Couldn't read the vault's flags: ${error.message}`);
  return withEvidence((data ?? []) as FlagRow[]);
}

/** The open flags a document has evidence on, the newest first. */
export async function listDocFlags(docId: string): Promise<FlagView[]> {
  const mine = await db().from("doc_flag_evidence").select("flag_id").eq("doc_id", docId);
  if (mine.error) throw new Error(`Couldn't read the document's evidence: ${mine.error.message}`);
  const ids = [...new Set(((mine.data ?? []) as { flag_id: string }[]).map((e) => e.flag_id))];
  if (ids.length === 0) return [];
  const { data, error } = await db().from("doc_flags").select(VIEW_COLUMNS).in("id", ids).eq("status", "open").order("found_at", { ascending: false });
  if (error) throw new Error(`Couldn't read the document's flags: ${error.message}`);
  return withEvidence((data ?? []) as FlagRow[]);
}

/**
 * A document's current text was confirmed: it is no longer unchecked. Done as
 * the confirmation is recorded, not left for the next scan, which only looks
 * at documents whose text changed.
 */
export async function closeUnchecked(vaultId: string | null, docId: string, by: string): Promise<void> {
  if (!vaultId) return;
  const flag = await docFlagsStore.findFlag(vaultId, "unchecked", `doc:${docId}`);
  if (flag?.status !== "open") return;
  const now = new Date().toISOString();
  await docFlagsStore.updateFlag(flag.id, { status: "resolved", resolved_by: by, resolved_at: now, resolution: { by, note: null }, updated_at: now });
}

/**
 * Say a flag on this document is not one. It stays closed while its sides
 * stay the same. False: the document has no such open flag.
 */
export async function dismissFlag(docId: string, flagId: string, by: string, note: string | null): Promise<boolean> {
  const open = await listDocFlags(docId);
  if (!open.some((f) => f.id === flagId)) return false;
  const now = new Date().toISOString();
  await docFlagsStore.updateFlag(flagId, { status: "dismissed", resolved_by: by, resolved_at: now, resolution: { by, note }, updated_at: now });
  return true;
}
