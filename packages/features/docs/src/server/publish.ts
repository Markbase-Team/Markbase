import { supabase } from "@markbase/server/supabase";
import {
  behindPublished,
  acceptedMarkdown,
  checkpoint,
  getMarkdown,
  recordEdits,
  unrecordedEdits,
  archivedCount,
  listVersions,
  versionText,
  pinText,
  pinVersion,
  pinnedVersion,
  publishedMarkdown,
  versionCount,
  type VersionMeta,
} from "@markbase/shared/docs";
import { docResolver, wikiRefsIn, type LinkableDoc } from "@markbase/shared/docs/doc-links";
import { dreamForReaders } from "@markbase/shared/docs/dream-reader";
import type { PageLinks } from "@markbase/shared/docs/html";
import type { Actor } from "./auth";
import { shownTo } from "./doc-images";
import { isByDream, isFileOf } from "./dream-files";
import { indexPageId } from "./dream-index";
import { withVersion } from "./version-archive";
import { editDocCrdt, personOf, readDocCrdt, versionCredit } from "./doc-crdt";
import { getDocument, type DocumentRow } from "./documents";

const db = () => supabase.schema("docs");
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function slugify(s: string): string {
  const base = s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // accents
    .replace(/[^a-z0-9\s-]/g, "") // drop emoji/punct
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return base || "doc";
}

// The stable public slug assigned on first publish: a kebab-case title plus a
// short id suffix so two docs with the same title never collide.
export function publicSlug(title: string, docId: string): string {
  return `${slugify(title)}-${docId.slice(0, 8)}`;
}

/** A document that is not for readers outside. The message is for its owner. */
export class NotForReaders extends Error {}

/** The label a version gets when publishing records it. */
const PUBLISHED_LABEL = "Published";

/**
 * Pin a version of one document as its published one, and say which.
 *
 * With no `version`, the accepted text is published (track changes: what
 * nobody accepted yet stays off the page), pinned against the latest version,
 * recorded first (a no-op when the latest version already is the text as it
 * stands). With a `version`, that existing one is pinned.
 */
async function pinPublished(
  docId: string,
  rowContent: string | null,
  by: Actor,
  version?: number
): Promise<number> {
  if (version !== undefined) {
    // An archived version is pinned with its text: the public page never reads the archive.
    const pinned = await withVersion(docId, version, (archived) =>
      editDocCrdt(docId, rowContent ?? "", { actor: by }, (y) => {
        if (version < archivedCount(y)) pinText(y, version, versionText(archived, y, version));
        else pinVersion(y, version);
        return version;
      }),
    );
    return pinned.result;
  }
  const viewer = await personOf(by);
  const { result } = await editDocCrdt(docId, rowContent ?? "", { actor: by }, (y) => {
    // Recorded here rather than left to the seam, because the pin needs the
    // index of the version it records. The seam then has nothing new to add.
    if (versionCount(y) === 0) checkpoint(y, { ...versionCredit(by), label: PUBLISHED_LABEL });
    else recordEdits(y, unrecordedEdits(y), { label: PUBLISHED_LABEL });
    // The text as the publisher has it accepted: what waits for them stays off the public page.
    const index = versionCount(y) - 1;
    pinText(y, index, acceptedMarkdown(y, viewer));
    return index;
  });
  return result;
}

// Publish a doc to the web. Assigns a stable public slug on first publish
// (kept for re-publish), pins the version to show (see pinPublished) on the
// document and the current text on every other tab of its group, then stamps
// published_at. Owner-gated by the route.
export async function publishDocument(
  docId: string,
  by: Actor,
  version?: number
): Promise<{ slug: string; version: number }> {
  const doc = await getDocument(docId);
  if (!doc) throw new Error("Document not found");
  if (isIndexPage(doc)) throw new NotForReaders("This is the vault\u2019s index, for you and your agents, so it can\u2019t be published.");

  const pinned = await pinPublished(docId, doc.content, by, version);
  const { data: siblings } = await db()
    .from("documents")
    .select("id, content")
    .eq("tab_group_id", doc.tab_group_id);
  const others = ((siblings ?? []) as { id: string; content: string | null }[]).filter(
    (d) => d.id !== docId
  );
  await Promise.all(others.map((d) => pinPublished(d.id, d.content, by)));

  const slug = doc.public_slug ?? publicSlug(doc.title, docId);
  const { error } = await db()
    .from("documents")
    .update({ public_slug: slug, published_at: new Date().toISOString() })
    .eq("id", docId);
  if (error) throw error;
  return { slug, version: pinned };
}

/** What the publish dialog needs to know about a document's versions. */
export interface PublishVersions {
  /** The pinned version's index; null when unpinned (published before pins, or never). */
  version: number | null;
  /** The document has changed since the pinned version. */
  behind: boolean;
  /** The versions to choose from, oldest first: the ones the CRDT holds, not the archived. */
  versions: VersionMeta[];
}

export async function publishVersions(docId: string, rowContent: string | null): Promise<PublishVersions> {
  return readDocCrdt(docId, rowContent ?? "", (y) => ({
    version: pinnedVersion(y),
    behind: behindPublished(y),
    versions: listVersions(y),
  }));
}

/** Give a document a public address made from another title. The old one stops working; whether it is published does not change. */
export async function renewPublicAddress(docId: string, title: string): Promise<string> {
  const slug = publicSlug(title, docId);
  const { error } = await db().from("documents").update({ public_slug: slug }).eq("id", docId);
  if (error) throw error;
  return slug;
}

// Take a doc offline (keeps the slug so re-publishing restores the same URL).
export async function unpublishDocument(docId: string): Promise<void> {
  const { error } = await db()
    .from("documents")
    .update({ published_at: null })
    .eq("id", docId);
  if (error) throw error;
}

// The published doc for a public slug, or null if unknown / not published.
export async function getPublishedDoc(
  slug: string
): Promise<DocumentRow | null> {
  const { data, error } = await db()
    .from("documents")
    .select("*")
    .eq("public_slug", slug)
    .not("published_at", "is", null)
    .maybeSingle();
  if (error) throw error;
  return (data as DocumentRow | null) ?? null;
}

/**
 * The text a document is published as: its pinned version, or — published
 * before pins existed — the text as it stands.
 *
 * Read from the CRDT, never the row. The row's `content` is a mirror that only
 * some writers keep in step: an agent's edit through the API updates it;
 * typing in the editor or a file synced by the vault daemon does not. A page
 * published from the row showed whatever the row was created with — a document
 * written in the editor published as its title and nothing else (the launch
 * post, 2026-11-12). The row is only the seed for a document that has never
 * been opened and so has no CRDT yet.
 */
function liveMarkdown(docId: string, rowContent: string | null): Promise<string> {
  return readDocCrdt(docId, rowContent ?? "", publishedMarkdown);
}

/** The same, without what only the vault's own people may read of a page the dream wrote. */
async function shownMarkdown(d: TabRow): Promise<string> {
  const text = await liveMarkdown(d.id, d.content);
  return isByDream(d) && d.vault_id ? (await forReaders(text, d.vault_id)).text : text;
}

interface TabRow {
  id: string;
  title: string;
  content: string | null;
  path?: string | null;
  vault_id?: string | null;
  is_dream?: boolean;
}

/** One tab of a published document, with where it sits so its images resolve. */
export interface PublishedTab {
  id: string;
  title: string;
  content: string;
  /** The tab's path in its vault; image references are relative to it. */
  path: string | null;
  vaultId: string | null;
}

/** Where the `[[wiki links]]` of a published tab lead: to pages of its vault that are published too. A stranger learns nothing of the others. */
export async function publishedLinks(tab: Pick<PublishedTab, "content" | "vaultId">): Promise<PageLinks> {
  return tab.vaultId && wikiRefsIn(tab.content).length > 0 ? publishedIn(tab.vaultId) : () => null;
}

/** Where the published documents of a vault are read, by any name a link may have for them. */
async function publishedIn(vaultId: string): Promise<PageLinks> {
  const { data, error } = await db()
    .from("documents")
    .select("id, title, path, public_slug")
    .eq("vault_id", vaultId)
    .not("published_at", "is", null)
    .not("public_slug", "is", null)
    .is("deleted_at", null)
    .order("id");
  if (error) throw error;
  const resolve = docResolver(data as (LinkableDoc & { public_slug: string })[]);
  return (target) => {
    const page = resolve(target);
    return page && { title: page.title, href: `/p/${encodeURIComponent(page.public_slug)}` };
  };
}

const isIndexPage = (doc: DocumentRow): boolean => !!doc.vault_id && isFileOf(doc, indexPageId(doc.vault_id));

/** A page the dream wrote, for whoever has only its public address: it quotes documents they may not open. */
async function forReaders(markdown: string, vaultId: string) {
  const published = await publishedIn(vaultId);
  return dreamForReaders(markdown, (target) => published(target)?.href ?? null);
}

/** The documents a dream page rests on that are not published: what it says of them, whoever reads the page will know. */
export async function unpublishedSources(doc: DocumentRow): Promise<{ id: string; title: string }[]> {
  if (!isByDream(doc) || !doc.vault_id) return [];
  const { unpublished } = await forReaders(await readDocCrdt(doc.id, doc.content ?? "", getMarkdown), doc.vault_id);
  if (unpublished.length === 0) return [];
  const { data, error } = await db().from("documents").select("id, title").eq("vault_id", doc.vault_id).is("deleted_at", null).in("id", unpublished.filter((id) => UUID.test(id))).order("title");
  if (error) throw error;
  return data as { id: string; title: string }[];
}

// A published doc plus all tabs in its group (ordered left→right), so the public
// page can render the whole tabbed document, not just the published tab.
export async function getPublishedTabs(slug: string): Promise<{
  publishedAt: string | null;
  updatedAt: string;
  ownerId: string;
  tabs: PublishedTab[];
} | null> {
  const doc = await getPublishedDoc(slug);
  if (!doc) return null;
  const { data } = await db()
    .from("documents")
    .select("id, title, content, position, path, vault_id, is_dream")
    .eq("tab_group_id", doc.tab_group_id)
    .order("position", { ascending: true });
  const rows = (data ?? []) as TabRow[];
  const sources: TabRow[] = rows.length
    ? rows
    : [doc];
  const tabs = await Promise.all(
    sources.map(async (d) => ({
      id: d.id,
      title: d.title,
      content: await shownMarkdown(d),
      path: d.path ?? null,
      vaultId: d.vault_id ?? null,
    }))
  );
  return {
    publishedAt: doc.published_at,
    updatedAt: doc.updated_at,
    ownerId: doc.owner_id,
    tabs,
  };
}

/**
 * A tab's text as a published page shows it, or null when no published page
 * shows it: the document itself is published, or another tab of its group is.
 *
 * What lets a stranger load the tab's images (`GET /assets?doc=`): a reader
 * with no account may see exactly the files that page shows, and no others.
 */
export async function publishedTabText(
  docId: string
): Promise<{ markdown: string; path: string | null; vaultId: string | null; ownerId: string; shown: ReadonlySet<string> | null } | null> {
  const doc = await getDocument(docId);
  if (!doc) return null;
  let slug = doc.published_at ? doc.public_slug : null;
  if (!slug) {
    const { data } = await db()
      .from("documents")
      .select("public_slug, published_at, position")
      .eq("tab_group_id", doc.tab_group_id)
      .order("position", { ascending: true });
    const group = (data ?? []) as { public_slug: string | null; published_at: string | null }[];
    slug = group.find((g) => g.published_at && g.public_slug)?.public_slug ?? null;
  }
  if (!slug) return null;
  const tab = (await getPublishedTabs(slug))?.tabs.find((t) => t.id === docId);
  return tab ? { markdown: tab.content, path: tab.path, vaultId: tab.vaultId, ownerId: doc.owner_id, shown: shownTo(null, doc) } : null;
}

// Every currently-published doc (for the sitemap).
export async function listPublishedDocs(): Promise<
  { slug: string; updatedAt: string }[]
> {
  const { data, error } = await db()
    .from("documents")
    .select("public_slug, updated_at")
    .not("published_at", "is", null);
  if (error) throw error;
  return (data ?? [])
    .filter((d): d is { public_slug: string; updated_at: string } =>
      Boolean(d.public_slug)
    )
    .map((d) => ({ slug: d.public_slug, updatedAt: d.updated_at }));
}
