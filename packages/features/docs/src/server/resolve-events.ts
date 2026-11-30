import { supabase } from "@markbase/server/supabase";
import { HOOK_EVENT_ACTIONS } from "@markbase/shared/analytics/hook-events";
import { agentLabel, mentionOf, pathsMatch, type DocEventFields, type JSONValue, type LinkReason } from "@markbase/shared/docs";
import { ownerDisplayName } from "./owner-name";
import { queryDocuments } from "./query-documents";
import type { IncomingEvent } from "./webhook-sources";

// Which documents an outside event is about, and why. A query, never a
// judgment:
//
//   - a change to code: documents whose `covers` globs match a changed file,
//     and documents whose text names one (with the step that names it);
//   - an incident: documents whose `service` is the alert's, and documents an
//     agent read while the incident was open (a runbook the responder's agent
//     opened is about that incident whether or not its fields say so).

export interface DocLink {
  docId: string;
  fields: DocEventFields;
  reason: Exclude<LinkReason, "self">;
  detail: string | null;
}

/** The most documents one event is checked against. */
const MAX_CANDIDATES = 2000;
/** How long before a resolution a triggered time is assumed when the alert gave none. */
const DEFAULT_OPEN_MS = 24 * 60 * 60 * 1000;
/** The actions that are an agent reading a document. */
const READ_ACTIONS = [HOOK_EVENT_ACTIONS.read, "docs_readDoc"];

function coversOf(value: JSONValue | undefined): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  return [];
}

/** The text of every document in a vault, by id, for finding which name a file. */
async function contentsOf(vaultId: string): Promise<Map<string, string>> {
  const { data, error } = await supabase
    .schema("docs")
    .from("documents")
    .select("id, content")
    .eq("vault_id", vaultId)
    .is("deleted_at", null)
    .limit(MAX_CANDIDATES);
  if (error) throw new Error(`Couldn't read the vault's documents: ${error.message}`);
  return new Map((data ?? []).map((row) => [row.id as string, (row.content as string | null) ?? ""]));
}

/** For a change to code: documents by `covers`, then by a mention of a changed file. */
async function linkCodeChange(event: IncomingEvent, vault: { id: string; owner_id: string }): Promise<DocLink[]> {
  const [candidates, contents] = await Promise.all([
    queryDocuments({ userId: vault.owner_id, contains: {}, limit: MAX_CANDIDATES, vaultId: vault.id }),
    contentsOf(vault.id),
  ]);
  const links: DocLink[] = [];
  for (const doc of candidates) {
    const content = contents.get(doc.id) ?? "";
    const covers = coversOf(doc.properties.covers);
    const glob = covers.find((g) => pathsMatch([g], event.files)) ?? null;
    const covered = glob ? event.files.filter((f) => pathsMatch([glob], [f])) : [];
    // The file the line names: one the text mentions, else the first covered one.
    let mention: { file: string; step: number | null } | null = null;
    for (const file of event.files) {
      const m = mentionOf(content, file);
      if (m) {
        mention = { file, step: m.step };
        break;
      }
    }
    if (!glob && !mention) continue;
    const file = mention?.file ?? covered[0];
    const fields: DocEventFields = {
      ...event.fields,
      files: glob ? covered : [file],
      file,
      ...(mention?.step ? { step: mention.step } : {}),
    };
    links.push(glob ? { docId: doc.id, fields, reason: "covers", detail: glob } : { docId: doc.id, fields, reason: "mentions", detail: file });
  }
  return links;
}

/** How many document ids one query asks about. */
const ID_CHUNK = 200;

/** Who read which of the documents, as agents, in a window: "Jessie's Claude" by document id. */
async function readersDuring(candidateIds: string[], from: string, to: string): Promise<Map<string, string>> {
  const readers = new Map<string, string>();
  for (let i = 0; i < candidateIds.length; i += ID_CHUNK) {
    const { data, error } = await supabase
      .from("user_analytics_events")
      .select("doc_id, owner_id, client, provider")
      .in("doc_id", candidateIds.slice(i, i + ID_CHUNK))
      .eq("actor_kind", "agent")
      .eq("outcome", "success")
      .in("action", READ_ACTIONS)
      .gte("created_at", from)
      .lte("created_at", to)
      .order("created_at", { ascending: true });
    if (error) throw new Error(`Couldn't read who opened the documents: ${error.message}`);
    for (const row of data ?? []) {
      const docId = row.doc_id as string;
      if (readers.has(docId)) continue;
      const owner = await ownerDisplayName(row.owner_id as string);
      const tool = (row.client as string | null) ?? (row.provider as string | null) ?? "agent";
      readers.set(docId, `${owner}'s ${agentLabel(tool)}`);
    }
  }
  return readers;
}

/** For an incident: documents of the alert's service, and documents an agent read while it was open. */
async function linkIncident(event: IncomingEvent, vault: { id: string; owner_id: string }): Promise<DocLink[]> {
  const [byService, candidates] = await Promise.all([
    event.service
      ? queryDocuments({ userId: vault.owner_id, contains: { service: event.service }, limit: MAX_CANDIDATES, vaultId: vault.id })
      : Promise.resolve([]),
    queryDocuments({ userId: vault.owner_id, contains: {}, limit: MAX_CANDIDATES, vaultId: vault.id }),
  ]);
  const atMs = Date.parse(event.at);
  const [from, to] =
    event.kind === "incident.resolved"
      ? [new Date(atMs - (event.fields.duration_s === undefined ? DEFAULT_OPEN_MS : event.fields.duration_s * 1000)).toISOString(), event.at]
      : [event.at, new Date().toISOString()];
  const readers = await readersDuring(candidates.map((d) => d.id), from, to);

  const links: DocLink[] = [];
  const linked = new Set<string>();
  for (const doc of byService) {
    const reader = readers.get(doc.id);
    links.push({ docId: doc.id, fields: { ...event.fields, ...(reader ? { reader } : {}) }, reason: "service", detail: event.service });
    linked.add(doc.id);
  }
  for (const [docId, reader] of readers) {
    if (linked.has(docId)) continue;
    links.push({ docId, fields: { ...event.fields, reader }, reason: "read_during", detail: reader });
  }
  return links;
}

/** The documents an event is about, with the fields the timeline shows for each. */
export async function linkEvent(event: IncomingEvent, vault: { id: string; owner_id: string }): Promise<DocLink[]> {
  if (event.kind === "pr.merged" || event.kind === "commit.pushed") {
    return event.files.length ? linkCodeChange(event, vault) : [];
  }
  return linkIncident(event, vault);
}
