"use client";

import { api } from "@markbase/shared/api-client";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { readLocalJson, removeLocal, writeLocalJson } from "./local-store";
import { toast } from "sonner";
import { usePrompt } from "@markbase/ui/prompt-dialog";
import { useNavigation } from "@markbase/ui/navigation";
import { cn } from "@markbase/ui/utils";
import { LocalDate } from "./local-date";
import { useActiveDocId, useIsActiveDoc } from "./active-doc";
import { LinkedSection } from "./linked-files";
import { DocIcon } from "./doc-icon";
import {
  Bot,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Folder,
  FolderOpen,
  Loader2,
  Pencil,
  Trash2,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";
import { buildFolderTree, filePathIn, filesUnder, folderOf, moveFolder, renameFolder, type FolderNode, type Move } from "@markbase/shared/folders";
import { nextPollDelay } from "@markbase/shared/poll-backoff";
import { intentFromClick, type OpenIntent } from "@markbase/shared/docs/workspace-tabs";
import { DREAM_FOLDER, inDreamFolder, inPrivate, intoKnowledge, intoPrivate, isPrivate, isTemplate, KNOWLEDGE, PRIVATE_FOLDER, INDEX_PATH } from "@markbase/shared/docs/knowledge";
import { isSharedScope, SHARED_SCOPE } from "./scope";
import { useHasDream } from "./use-has-dream";
import { useVaultKind } from "./use-vault-kind";
import { readLocalVaultDocs, type VaultIndexEntry } from "./vault-index-client";
import { useDocsPorts, type VaultsPort } from "./ports";
import { useMountedVaults } from "./use-mounted-vaults";
import { FolderSync } from "lucide-react";
import {
  fetchDocList,
  invalidateDocLists,
  peekDocList,
  subscribeDocLists,
} from "./doc-list-fetch";

export type DocMeta = {
  id: string;
  title: string;
  /** Vault-relative path; null on docs created before paths existed. */
  path: string | null;
  version: number;
  updated_at: string;
  /**
   * The opening prose, shown when the pointer rests on the document in the sidebar. Absent for an
   * empty document, and from a local index written before it was recorded —
   * the network's list fills it in.
   */
  excerpt?: string;
};

/** What's being dragged: a single document, or a whole folder subtree. */
type Drag = { kind: "doc" | "folder"; path: string };

/** Where a doc sits in the tree. Mirrors the vault's fallback exactly: a doc with
 *  no path yet shows at the root under its title — where the vault also puts it. */
function pathOf(d: DocMeta): string {
  if (d.path) return d.path;
  const base = (d.title || "Untitled").replace(/[/\\:*?"<>|]+/g, "-").trim() || "Untitled";
  return `${base}.md`;
}

/**
 * The folder/doc tree for one vault (or every doc you can see when `vaultId` is
 * null). Owns loading, create, delete, rename, and drag-and-drop move — the same
 * folder engine the vault daemon uses, so the web tree and the folders on disk
 * are always the same shape.
 *
 * How a doc opens is the caller's call: the page navigates to it, the sidebar
 * opens it as a tab. That's `onOpenDoc`.
 */
/**
 * The folders you have shut, per vault, kept on this device.
 *
 * Per vault because the arrangement is about that vault's shape; per device
 * because it is a view preference, not something to sync. Reading is defensive:
 * a key someone hand-edited, or written by an older shape of this code, must
 * leave the tree fully expanded rather than throw during render.
 */
const COLLAPSED_KEY = "mb:collapsedFolders";

function collapsedKey(vaultId: string | null): string {
  return `${COLLAPSED_KEY}:${vaultId ?? "all"}`;
}

function readCollapsed(vaultId: string | null): Set<string> | null {
  // Checked, not cast: this is whatever was in storage last, possibly written by
  // an older build.
  const paths = readLocalJson(collapsedKey(vaultId));
  if (!Array.isArray(paths)) return null;
  return new Set(paths.filter((p): p is string => typeof p === "string"));
}

function writeCollapsed(vaultId: string | null, collapsed: Set<string> | null): void {
  const key = collapsedKey(vaultId);
  // Nobody has arranged this one: store nothing, so it keeps following the vault's size.
  if (collapsed === null) removeLocal(key);
  else writeLocalJson(key, [...collapsed]);
}

/**
 * A vault with more documents than this starts with its folders shut. All open,
 * a hundred files are three screens of rows that look the same; shut, they are
 * ten names.
 */
const LONG_LIST = 40;

/** Every folder a path is in, outermost first. */
function foldersAbove(path: string): string[] {
  const parts = folderOf(path).split("/").filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** Names in reading order: "Dec 8" before "Dec 15". */
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * Keeps the open document in sight: opens the folders it is in, and scrolls to
 * its row when it was opened from elsewhere (a link, a tab, search). Apart from
 * the tree, which is not redrawn when the open document changes.
 */
function KeepInSight({ pathOfDoc, heldFor, onOpenDocAt }: { pathOfDoc: ReadonlyMap<string, string>; heldFor: string | null; onOpenDocAt: (docId: string, folders: string[]) => void }) {
  const docId = useActiveDocId();
  const path = docId ? pathOfDoc.get(docId) : undefined;
  useEffect(() => {
    if (docId && path !== undefined) onOpenDocAt(docId, foldersAbove(path));
  }, [docId, path, onOpenDocAt]);
  // Once its folders are open and the last document's are shut, which moves the rows.
  useEffect(() => {
    const row = heldFor ? document.querySelector(`[data-doc-row=${JSON.stringify(heldFor)}]`) : null;
    const list = row?.closest("[data-doc-list]");
    if (!row || !list) return;
    const at = row.getBoundingClientRect();
    const seen = list.getBoundingClientRect();
    // Already in sight (it was clicked here): the list stays where it is.
    if (at.top < seen.top || at.bottom > seen.bottom) row.scrollIntoView?.({ block: "center" });
  }, [heldFor]);
  return null;
}

/** Every folder path in the tree, root excluded (it is not a row). */
function allFolderPaths(node: FolderNode): string[] {
  return node.folders.flatMap((f) => [f.path, ...allFolderPaths(f)]);
}

/**
 * The Knowledge section's key among the folders: what is shut, what is being
 * dropped on. It is everything outside Private and Dream, so no document's
 * path has it in it, and no real folder can be called this.
 */
const KNOWLEDGE_KEY = "/knowledge";

/**
 * The parts a vault with a dream is split into. A section is a heading, not a
 * folder: always there, and never renamed, moved or deleted. Folders and
 * documents go under it. Its icon says whose writing it is.
 */
type Section = { path: string; name: string; icon: LucideIcon; about: string; empty: string };
const READ: Section = { path: KNOWLEDGE_KEY, name: KNOWLEDGE, icon: User, about: "Read by dream", empty: "New files go here" };
const DREAM: Section = { path: DREAM_FOLDER, name: "Dream", icon: Bot, about: "Written by dream", empty: "Nothing written yet" };
const PERSONAL: Section = { path: PRIVATE_FOLDER, name: PRIVATE_FOLDER, icon: User, about: "Not read by dream", empty: "Drop files here to keep them from dream" };
/** In a team's vault the two are also who can open a file: the team, or only you. */
const SHARED: Section = { ...READ, icon: Users, about: "Everyone in this vault can open these", empty: "Move files here to share them" };
const MINE: Section = { ...PERSONAL, about: "Only you can open these", empty: "New files go here" };
const SECTION_PATHS = [DREAM.path, READ.path, PERSONAL.path];

/** Only the dream writes in its section, so all that can be dropped there is what is in it already. Its templates are people's. */
function takesDrop(target: string, dragged: string): boolean {
  return !inDreamFolder(target) || isTemplate(`${target}/`) || inDreamFolder(dragged);
}

/** A sidebar row's rename and delete: no room taken from the name until the row is under the pointer or the keyboard is on it. */
const ROW_ACTION = "hidden p-1 group-hover:block group-has-[:focus-visible]:block";

/** Tells a row whether its document is the open one, without re-rendering the tree. */
function IfActive({ docId, children }: { docId: string; children: (active: boolean) => ReactNode }) {
  return children(useIsActiveDoc(docId));
}

/**
 * Where a sidebar row, and so its highlight, starts. The indent alone says which
 * folder a row is in, so a file and a folder side by side start at the same place.
 */
const rowStart = (depth: number) => 4 + depth * 20;

/** From there to what the row shows first: a folder's icon, or a file's title. */
const ROW_INSET = 6;

/** What the dream's logo and the gap after it (`size-4`, `gap-2`) take before a title. */
const LOGO_ROOM = 24;

/** First retry after the list request fails; later ones back off from here. */
const LIST_RETRY_MS = 5_000;

export function VaultTree({
  vaultId,
  onOpenDoc,
  variant = "page",
  reloadKey = 0,
  awaitingScope = false,
  syncing = null,
  dream = null,
}: {
  vaultId: string | null;
  /** Open a document — in the current tab, or a new one (⌘/Ctrl or middle click). */
  onOpenDoc: (docId: string, title: string | undefined, intent: OpenIntent) => void;
  variant?: "page" | "sidebar";
  /** Change this to re-fetch the doc list in place (keeps folders expanded) — the
   *  shell bumps it when the vault's docs change, including daemon-synced files. */
  reloadKey?: number;
  /** The caller hasn't resolved which vault to show yet. Holds the fetch instead
   *  of reading `vaultId: null` as "every vault": the sidebar mounts before
   *  /api/v1/vaults answers, and the unscoped list is a whole extra round trip
   *  whose result is thrown away a moment later when the real vault arrives. */
  awaitingScope?: boolean;
  /** The vault's first sync, while it runs — shown under the tree. */
  syncing?: { done: number; total: number } | null;
  /** The way into the vault's dream, first in its section. */
  dream?: ReactNode;
}) {
  const { push, refresh } = useNavigation();
  const dense = variant === "sidebar";
  // "Shared with me" is read-only: those docs live in someone else's vault, so
  // there's nothing here to create, move, rename, or (for docs you don't own)
  // delete.
  const readOnly = isSharedScope(vaultId);
  // Shared-with-me, a single vault, or everything when none is chosen.
  const url = isSharedScope(vaultId)
    ? "/api/v1/docs?scope=shared"
    : vaultId
      ? `/api/v1/docs?vault=${encodeURIComponent(vaultId)}`
      : "/api/v1/docs";
  // Seed straight from the app-lifetime cache: a list we've already loaded
  // renders immediately, with no spinner and no request, however many times this
  // tree is mounted and unmounted.
  const cached = peekDocList<{ docs?: DocMeta[] }>(url);
  const ask = usePrompt();
  const [docs, setDocs] = useState<DocMeta[]>(cached?.docs ?? []);
  const [loading, setLoading] = useState(!cached);
  // The list could not be read. Distinct from "the vault is empty", which is what
  // a failed load used to look like — the most misleading thing this tree can say.
  const [loadError, setLoadError] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  // Bumped by "Try again" — the caller's reloadKey is for data changes, not retries.
  const [reloadNonce, setReloadNonce] = useState(0);
  // Which folders are shut. Remembered per vault, because a tree you have tidied
  // is a layout you chose: it was rebuilt from scratch on every mount, so every
  // navigation threw the arrangement away and reopened everything.
  // Null until someone arranges it: then the vault's size decides (LONG_LIST).
  const [arranged, setArranged] = useState<Set<string> | null>(() => readCollapsed(vaultId));
  // The folders the open document is in. Open while it is, and not part of the
  // arrangement, so following links does not leave every folder open behind you.
  const [holding, setHolding] = useState<ReadonlySet<string>>(new Set());
  const [heldFor, setHeldFor] = useState<string | null>(null);
  const holdOpen = useCallback((docId: string, folders: string[]) => {
    setHolding(new Set(folders));
    setHeldFor(docId);
  }, []);
  const [emptyPrivateOpen, setEmptyPrivateOpen] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /**
   * Local first, network second.
   *
   * A vault mounted here IS these documents — they are files, and the daemon
   * keeps an index beside the folder saying which document each file is. Reading
   * that is a disk read, so it is what the tree paints from; the request that
   * follows corrects and completes it. The network still knows things the disk
   * cannot (a vault not mounted on this machine, "Shared with me", a document
   * made elsewhere and not yet synced down), which is why it is asked at all —
   * but it is no longer what the tree WAITS for.
   *
   * The order matters beyond speed. When the fetch failed, the tree had nothing
   * to fall back on and said "Nothing in this vault yet" — the one sentence that
   * makes a working vault look destroyed.
   */
  const loadedOnceRef = useRef(!!cached);
  // Which list's network answer is on screen. Until it's this `url`, what's shown
  // is the disk index a failed request fell back to, and the retry below keeps
  // asking. A focus event can't be relied on to fix it: a window that already
  // has focus never gets one, so a tree loaded during an outage stayed stale.
  const networkListFor = useRef<string | null>(cached ? url : null);
  // Consecutive failed requests for the list — the retry's backoff.
  const failedLoads = useRef(0);
  const { vaults: vaultsPort } = useDocsPorts();
  useEffect(() => {
    if (awaitingScope) return; // nothing to ask for yet — keep showing "Loading…"
    const silent = loadedOnceRef.current;
    let retry: ReturnType<typeof setTimeout> | undefined;
    if (!silent) setLoading(true);
    let cancelled = false;
    // The network answered: it is the fuller picture, so it replaces what we have.
    const apply = (d: { docs?: DocMeta[] } | undefined) => {
      if (!cancelled && d) setDocs(d.docs ?? []);
    };
    const fromIndex = (local: VaultIndexEntry[]) =>
      local.map((d) => ({
        id: d.id,
        title: d.title,
        path: d.path,
        version: d.version,
        updated_at: d.updated_at,
        excerpt: d.excerpt,
      }));
    const readDisk = (): Promise<VaultIndexEntry[] | null> =>
      vaultId && !isSharedScope(vaultId)
        ? readLocalVaultDocs(vaultsPort, vaultId)
        : Promise.resolve(null);

    // 1. Memory, if this session already fetched it — fresher than the disk.
    // 2. Otherwise the disk, painted the moment it is read.
    if (!peekDocList(url)) {
      void readDisk().then((local) => {
        // Unless the network got here first; never replace fresher with older.
        if (cancelled || loadedOnceRef.current || !local) return;
        setDocs(fromIndex(local));
        setLoading(false);
      });
    }

    // 3. The network, always — for what the disk cannot know.
    fetchDocList<{ docs?: DocMeta[] }>(url)
      .then((d) => {
        apply(d);
        if (cancelled) return;
        setLoadError(false);
        networkListFor.current = url;
        failedLoads.current = 0;
      })
      .catch(async () => {
        // Not the network's list on screen yet: ask again, less often each time.
        if (!cancelled && networkListFor.current !== url) {
          retry = setTimeout(
            () => setReloadNonce((n) => n + 1),
            nextPollDelay(LIST_RETRY_MS, ++failedLoads.current)
          );
        }
        // A refresh that fails while a good list is on screen leaves it there.
        if (cancelled || loadedOnceRef.current) return;
        // Nothing on screen yet, so try the disk before admitting defeat: being
        // offline is not the same as the vault being empty.
        const local = await readDisk();
        if (cancelled) return;
        if (local) setDocs(fromIndex(local));
        else setLoadError(true);
      })
      .finally(() => {
        if (cancelled) return;
        loadedOnceRef.current = true;
        if (!silent) setLoading(false);
      });
    const unsubscribe = subscribeDocLists(() => apply(peekDocList(url)));
    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
      unsubscribe();
    };
  }, [url, vaultId, reloadKey, reloadNonce, awaitingScope, vaultsPort]);

  // Follow the vault: switching to another one shows ITS arrangement, not the
  // one left over from the vault before it.
  const shownVault = useRef(vaultId);
  useEffect(() => {
    if (shownVault.current === vaultId) return;
    shownVault.current = vaultId;
    setArranged(readCollapsed(vaultId));
  }, [vaultId]);

  useEffect(() => {
    writeCollapsed(vaultId, arranged);
  }, [vaultId, arranged]);

  const hasDream = useHasDream(vaultId);
  const kind = useVaultKind(vaultId);
  const inSections = hasDream || kind === "team";
  // The same folder engine the vault uses, so the web tree and the folders on
  // disk are always the same shape. Two docs can share a path (e.g. two untitled
  // ones), so a path maps to a list.
  const { root, sections, docsByPath, paths } = useMemo(() => {
    const byPath = new Map<string, DocMeta[]>();
    for (const d of docs) {
      const p = pathOf(d);
      const at = byPath.get(p);
      if (at) at.push(d);
      else byPath.set(p, [d]);
    }
    // The dream's page that says where to look is the first of its files.
    const ps = [...byPath.keys()].sort((a, b) => Number(b === INDEX_PATH) - Number(a === INDEX_PATH) || byName.compare(a, b));
    const tree = buildFolderTree(ps);
    const parts: { section: Section; node: FolderNode }[] = [];
    // The folders these are in are the sections, so what is in them goes under the heading.
    const within = (is: (path: string) => boolean): FolderNode => {
      // Two folders are Private when one is spelled "private".
      const own = tree.folders.filter((f) => is(f.path));
      return { ...tree, folders: own.flatMap((f) => f.folders), files: own.flatMap((f) => f.files) };
    };
    if (hasDream) parts.push({ section: DREAM, node: within(inDreamFolder) });
    if (kind === "team") {
      const isKnowledge = (path: string) => path === KNOWLEDGE;
      const mine = within(inPrivate);
      const loose = tree.folders.filter((f) => !isKnowledge(f.path) && !inPrivate(f.path) && !(hasDream && inDreamFolder(f.path)));
      parts.push(
        { section: SHARED, node: within(isKnowledge) },
        { section: MINE, node: { ...tree, folders: [...loose, ...mine.folders], files: [...tree.files, ...mine.files] } },
      );
    } else if (hasDream) {
      const isPart = (f: FolderNode) => inDreamFolder(f.path) || inPrivate(f.path);
      parts.push(
        { section: READ, node: { ...tree, folders: tree.folders.filter((f) => !isPart(f)) } },
        { section: PERSONAL, node: within(inPrivate) },
      );
    }
    return { root: tree, sections: parts, docsByPath: byPath, paths: ps };
  }, [docs, hasDream, kind]);

  const pathOfDoc = useMemo(() => new Map(docs.map((d) => [d.id, pathOf(d)])), [docs]);
  const collapsed = useMemo(() => arranged ?? new Set(docs.length > LONG_LIST ? allFolderPaths(root) : []), [arranged, docs.length, root]);
  const isOpen = (folder: string) => holding.has(folder) || !collapsed.has(folder);

  /**
   * Apply the moves the folder engine computed: every affected document's path is
   * written back with PATCH. The vault picks the change up over the CRDT and moves
   * the file on disk — same engine, same result, whichever side you drag on.
   */
  async function applyMoves(moves: Move[]) {
    if (readOnly || moves.length === 0 || busy) return;
    const targets = moves.flatMap((mv) =>
      (docsByPath.get(mv.from) ?? []).map((d) => ({ id: d.id, to: mv.to }))
    );
    if (targets.length === 0) return;

    setBusy(true);
    const before = docs;
    // Optimistic: re-render the tree immediately.
    setDocs((ds) =>
      ds.map((d) => {
        const t = targets.find((x) => x.id === d.id);
        return t ? { ...d, path: t.to } : d;
      })
    );
    try {
      const results = await Promise.all(
        targets.map((t) =>
          api.request(`/api/v1/docs/${t.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: t.to }),
          })
        )
      );
      const refused = results.find((r) => !r.ok);
      if (refused) {
        setDocs(before); // roll back on any failure
        const { error } = (await refused.json().catch(() => ({}))) as { error?: string };
        toast.error(error ?? "Couldn't move it. Try again.");
      }
    } catch {
      setDocs(before);
    } finally {
      // Paths changed (or a rollback did) — the cached lists describe neither.
      invalidateDocLists();
      setBusy(false);
    }
  }

  function onDropOn(targetFolder: string) {
    const d = drag;
    setDrag(null);
    setDropTarget(null);
    if (!d || (inSections && !takesDrop(targetFolder, d.path))) return;
    // Between the two, its folders come along. What is there already goes to the top.
    if (targetFolder === KNOWLEDGE_KEY) {
      if (isPrivate(d.path, kind)) targetFolder = folderOf(intoKnowledge(d.path, kind));
      else targetFolder = kind === "team" ? KNOWLEDGE : "";
    } else if (inSections && targetFolder === PRIVATE_FOLDER && !isPrivate(d.path, kind)) targetFolder = folderOf(intoPrivate(d.path, kind));
    try {
      if (d.kind === "doc") {
        const filename = d.path.slice(d.path.lastIndexOf("/") + 1);
        const to = filePathIn(targetFolder, filename);
        if (to !== d.path) void applyMoves([{ from: d.path, to }]);
      } else {
        void applyMoves(moveFolder(paths, d.path, targetFolder));
      }
    } catch (e) {
      // The engine refuses a folder moved into itself/a descendant, or a collision.
      alert(e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * Rename a document. The explicit gesture — and the only one there was not.
   *
   * Titling used to happen only as a side effect of editing: type a heading, and
   * the document (and, because the path follows the title, the FILE) was renamed
   * under you. That is how a blog post became "The setup.md" and its original went
   * to .trash. Automatic titling is now limited to documents that have no title,
   * which leaves renaming needing somewhere deliberate to live. Here it is, beside
   * the folder rename it mirrors.
   */
  async function renameDoc(doc: DocMeta) {
    const current = doc.title ?? "";
    const next = await ask({
      title: `Rename "${current || "Untitled"}"`,
      initial: current,
      confirmLabel: "Rename",
    });
    if (!next || next === current) return;

    const before = docs;
    // Optimistic: the tree reads better if the new name lands immediately.
    setDocs((ds) => ds.map((d) => (d.id === doc.id ? { ...d, title: next } : d)));
    try {
      const res = await api.request(`/api/v1/docs/${doc.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        // The heading follows: the name on the left and the h1 on the right
        // are the same thing, whichever one was edited.
        body: JSON.stringify({ title: next, syncHeading: true }),
      });
      if (!res.ok) throw new Error(`Couldn't rename "${current || "Untitled"}"`);
      // The title moved, and the server moved the path with it — the cached lists
      // still carry both old values.
      invalidateDocLists();
    } catch (e) {
      setDocs(before);
      alert(e instanceof Error ? e.message : String(e));
    }
  }

  async function rename(folder: string) {
    const current = folder.slice(folder.lastIndexOf("/") + 1);
    const next = await ask({ title: `Rename "${current}"`, initial: current, confirmLabel: "Rename" });
    if (!next || next === current) return;
    try {
      void applyMoves(renameFolder(paths, folder, next));
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * Delete a folder — meaning the documents in it. A folder has no existence of
   * its own here: it IS the shared prefix of its documents' paths, so there is
   * nothing else to remove.
   */
  async function removeFolder(folder: string) {
    if (readOnly || busy) return;
    const victims = filesUnder(paths, folder).flatMap((path) => docsByPath.get(path) ?? []);
    const name = folder.slice(folder.lastIndexOf("/") + 1);
    const ok = confirm(
      victims.length === 0
        ? `Delete the folder "${name}"?`
        : `Delete "${name}" and the ${victims.length} document${victims.length === 1 ? "" : "s"} in it?\n\n` +
            victims.map((d) => `  • ${d.title || "Untitled"}`).join("\n") +
            `\n\nYou can restore ${victims.length === 1 ? "it" : "them"} from Trash, in the vault's menu.`
    );
    if (!ok) return;
    setBusy(true);
    try {
      // Sequential on purpose: a partial failure should stop rather than race on,
      // and a folder holds few enough documents that it costs nothing.
      for (const d of victims) {
        const res = await api.request(`/api/v1/docs/${d.id}`, { method: "DELETE" });
        if (!res.ok) throw new Error(`Couldn't delete "${d.title || "Untitled"}"`);
      }
      setDocs((prev) => prev.filter((d) => !victims.some((v) => v.id === d.id)));
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
      refresh(); // resync after a partial delete rather than guess
    } finally {
      invalidateDocLists(); // documents are gone; the cached lists still list them
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (deleting) return;
    if (!confirm("Delete this document? You can restore it from Trash, in the vault's menu.")) return;
    setDeleting(id);
    try {
      const res = await api.request(`/api/v1/docs/${id}`, { method: "DELETE" });
      if (res.ok) {
        setDocs((ds) => ds.filter((d) => d.id !== id));
        invalidateDocLists(); // the cached lists still list this document
      }
    } finally {
      setDeleting(null);
    }
  }

  // Called, not rendered as components: a component made in here is a new one on
  // every render, so its rows were taken out of the page and put back each time
  // a drag moved over them, and the browser never delivered the drop.
  function docRow(doc: DocMeta, depth: number) {
    const p = pathOf(doc);
    // Only a file the dream wrote has an icon, its logo: one on every row said nothing.
    // In the sidebar any other title starts where the icons of the folders beside it
    // do, so it never reads as inside one of them.
    const byDream = inDreamFolder(p) && !isTemplate(p);
    const indent = dense ? ROW_INSET : 40 + depth * 20;
    return (
      <IfActive key={doc.id} docId={doc.id}>
      {(active) => (
      <>
      <li
        data-doc-row={doc.id}
        className={cn(
          "group flex items-center",
          active ? "bg-selected" : "hover:bg-muted",
          dense && "my-0.5 mr-1 rounded-sm",
          drag?.path === p && "opacity-50"
        )}
        style={dense ? { marginLeft: `${rowStart(depth)}px` } : undefined}
        aria-current={active ? "page" : undefined}
        draggable={!readOnly}
        onDragStart={() => !readOnly && setDrag({ kind: "doc", path: p })}
        onDragEnd={() => {
          setDrag(null);
          setDropTarget(null);
        }}
      >
        <button
          type="button"
          title={dense ? doc.excerpt : undefined}
          onClick={(e) => onOpenDoc(doc.id, doc.title, intentFromClick(e))}
          // Middle-click opens a new tab. It never fires `click`, and its default
          // on mousedown is autoscroll — hence both.
          onMouseDown={(e) => {
            if (e.button === 1) e.preventDefault();
          }}
          onAuxClick={(e) => {
            if (e.button !== 1) return;
            e.preventDefault();
            onOpenDoc(doc.id, doc.title, "new");
          }}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 text-left",
            dense ? "py-1 pr-1.5 text-sm" : "py-3 pr-4 text-muted-foreground"
          )}
          style={{ paddingLeft: `${indent}px` }}
        >
          {byDream && <DocIcon path={p} className="size-4" />}
          {dense ? (
            // One line, so many fit. How it opens is a hover away.
            <span className={cn("min-w-0 flex-1 truncate", active ? "font-semibold" : "text-foreground/80")}>{doc.title || "Untitled"}</span>
          ) : (
            <>
              <span className="min-w-0 flex-1 truncate">{doc.title || "Untitled"}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                <LocalDate value={doc.updated_at} />
              </span>
            </>
          )}
        </button>
        {!readOnly && (
          <button
            type="button"
            onClick={() => void renameDoc(doc)}
            aria-label={`Rename document ${doc.title || "Untitled"}`}
            title="Rename document"
            className={cn(
              "shrink-0 rounded text-muted-foreground transition hover:text-foreground",
              dense ? ROW_ACTION : "p-2 opacity-0 group-hover:opacity-100"
            )}
          >
            <Pencil className={dense ? "size-3.5" : "size-4"} />
          </button>
        )}
        {!readOnly && (
          <button
            type="button"
            onClick={() => remove(doc.id)}
            disabled={deleting === doc.id}
            aria-label="Delete document"
            title="Delete document"
            className={cn(
              "shrink-0 rounded text-muted-foreground transition hover:text-destructive",
              dense ? cn(ROW_ACTION, "mr-1 disabled:block") : "mr-2 p-2 opacity-0 group-hover:opacity-100 disabled:opacity-100"
            )}
          >
            {deleting === doc.id ? (
              <Loader2 className={cn("animate-spin", dense ? "size-3.5" : "size-4")} />
            ) : (
              <Trash2 className={dense ? "size-3.5" : "size-4"} />
            )}
          </button>
        )}
      </li>
      {dense && active && <LinkedSection docId={doc.id} title={doc.title} left={rowStart(depth) + indent + (byDream ? LOGO_ROOM : 0)} onOpenDoc={onOpenDoc} />}
      </>
      )}
      </IfActive>
    );
  }

  function nodes(node: FolderNode, depth: number): ReactNode {
    return (
      <>
        {node.folders.map((f) => {
          const open = isOpen(f.path);
          const FolderIcon = open ? FolderOpen : Folder;
          return (
            // An open folder ends with a gap, so one group reads apart from the next.
            <li key={f.path} className={cn("list-none", dense && open && "pb-2")}>
              <div
                className={cn(
                  "group flex items-center",
                  dense && "my-1 mr-1 rounded-sm",
                  dropTarget === f.path ? "bg-primary/30" : "hover:bg-muted"
                )}
                style={dense ? { marginLeft: `${rowStart(depth)}px` } : undefined}
                draggable={!readOnly}
                onDragStart={(e) => {
                  if (readOnly) return;
                  e.stopPropagation();
                  setDrag({ kind: "folder", path: f.path });
                }}
                onDragEnd={() => {
                  setDrag(null);
                  setDropTarget(null);
                }}
                onDragOver={(e) => {
                  if (readOnly) return;
                  dragOver(e, f.path);
                }}
                onDragLeave={() => setDropTarget((t) => (t === f.path ? null : t))}
                onDrop={(e) => {
                  if (readOnly) return;
                  e.preventDefault();
                  e.stopPropagation();
                  onDropOn(f.path);
                }}
              >
                <button
                  type="button"
                  onClick={() => toggle(f.path)}
                  aria-expanded={open}
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2 text-left",
                    dense ? "py-1 pr-1.5 text-sm font-medium" : "py-2 pr-2 text-muted-foreground"
                  )}
                  style={{ paddingLeft: `${dense ? ROW_INSET : 16 + depth * 20}px` }}
                >
                  {/* In the sidebar a folder, which turns into the arrow under the pointer. */}
                  {dense && <FolderIcon className="size-4 shrink-0 text-muted-foreground group-hover:hidden" aria-hidden />}
                  <ChevronRight
                    className={cn(
                      "size-4 shrink-0 text-muted-foreground transition-transform",
                      dense && "hidden group-hover:block",
                      open && "rotate-90"
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                </button>
                {dense && !open && (
                  <span className="mr-2 shrink-0 text-xs text-muted-foreground tabular-nums group-hover:hidden">
                    {filesUnder(paths, f.path).reduce((n, path) => n + docsByPath.get(path)!.length, 0)}
                  </span>
                )}
                {!readOnly && (
                  <>
                    <button
                      type="button"
                      onClick={() => void rename(f.path)}
                      aria-label={`Rename folder ${f.name}`}
                      title="Rename folder"
                      className={cn(
                        "shrink-0 rounded text-muted-foreground transition hover:text-foreground",
                        dense ? ROW_ACTION : "p-2 opacity-0 group-hover:opacity-100"
                      )}
                    >
                      <Pencil className={dense ? "size-3.5" : "size-4"} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeFolder(f.path)}
                      disabled={busy}
                      aria-label={`Delete folder ${f.name}`}
                      title="Delete folder and its documents"
                      data-testid={"delete-folder-" + f.path}
                      className={cn(
                        "shrink-0 rounded text-muted-foreground transition hover:text-destructive disabled:opacity-40",
                        dense ? cn(ROW_ACTION, "mr-1") : "mr-2 p-2 opacity-0 group-hover:opacity-100"
                      )}
                    >
                      <Trash2 className={dense ? "size-3.5" : "size-4"} />
                    </button>
                  </>
                )}
              </div>
              {open && (
                <ul>{nodes(f, depth + 1)}</ul>
              )}
            </li>
          );
        })}
        {node.files.flatMap((p) =>
          (docsByPath.get(p) ?? []).map((d) => docRow(d, depth))
        )}
      </>
    );
  }

  /** Something is held over `target`. Where it cannot go, the browser's "no" cursor says so. */
  function dragOver(e: DragEvent, target: string) {
    e.stopPropagation();
    if (drag && inSections && !takesDrop(target, drag.path)) return setDropTarget(null);
    e.preventDefault();
    setDropTarget(target);
  }

  /** A heading, and what is under it. All of it takes a drop, not the heading alone. */
  function sectionRows({ path, name, icon: Icon, about, empty }: Section, node: FolderNode) {
    const isEmpty = node.folders.length + node.files.length === 0;
    // Most vaults keep nothing private, so an empty Private is shut until someone opens it.
    const startsShut = path === PERSONAL.path && isEmpty && kind === "personal";
    const open = startsShut ? emptyPrivateOpen : isOpen(path);
    return (
      <li
        key={path}
        className={cn("list-none pb-4", dropTarget === path && "bg-primary/10")}
        onDragOver={(e) => dragOver(e, path)}
        onDragLeave={() => setDropTarget((t) => (t === path ? null : t))}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onDropOn(path);
        }}
      >
        <button
          type="button"
          onClick={() => (startsShut ? setEmptyPrivateOpen(!open) : toggle(path))}
          aria-expanded={open}
          title={about}
          data-testid={`section-${name.toLowerCase()}`}
          className="group/section mx-1 mb-0.5 flex w-[calc(100%-0.5rem)] items-center gap-1 rounded-md px-1.5 py-1 text-left text-xs font-medium text-muted-foreground/80 hover:bg-muted"
        >
          <Icon className="mr-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">{name}</span>
          <ChevronRight
            className={cn(
              "size-3 shrink-0 transition",
              open && "rotate-90 opacity-0 group-hover/section:opacity-100 group-focus-visible/section:opacity-100"
            )}
          />
        </button>
        {open && path === DREAM.path && dream}
        {open &&
          (isEmpty ? (path === DREAM.path && dream ? null : (
            <p className="px-2.5 py-1 text-xs text-muted-foreground/60">{empty}</p>
          )) : (
            <ul>{nodes(node, 0)}</ul>
          ))}
      </li>
    );
  }

  function toggle(path: string) {
    const next = new Set(collapsed);
    if (isOpen(path)) next.add(path);
    else next.delete(path);
    setArranged(next);
    setHolding(new Set([...holding].filter((held) => held !== path)));
  }

  // The sections are not folders: "collapse all" leaves them as they are.
  const folderPaths = (sections.length > 0 ? sections.map((s) => s.node) : [root]).flatMap(allFolderPaths);
  const anyOpen = folderPaths.some(isOpen);

  return (
    <div className={dense ? "flex min-h-0 flex-1 flex-col" : "space-y-4"}>
      <KeepInSight pathOfDoc={pathOfDoc} heldFor={heldFor} onOpenDocAt={holdOpen} />
      {/* One control, not two: with everything shut the only useful next move is
          to open it again. A separate disabled "expand all" beside it would be
          two buttons of which one is always dead. */}
      {folderPaths.length > 0 && (
        <div className={cn("flex justify-end", dense ? "px-2 pb-1" : "")}>
          <button
            type="button"
            onClick={() => {
              setArranged(new Set([...SECTION_PATHS.filter((p) => inSections && collapsed.has(p)), ...(anyOpen ? folderPaths : [])]));
              setHolding(new Set());
            }}
            aria-label={anyOpen ? "Collapse all folders" : "Expand all folders"}
            title={anyOpen ? "Collapse all folders" : "Expand all folders"}
            className="grid size-6 place-items-center rounded text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            {anyOpen ? (
              <ChevronsDownUp className="size-4" />
            ) : (
              <ChevronsUpDown className="size-4" />
            )}
          </button>
        </div>
      )}
      {readOnly && vaultsPort && <SharedVaultRow vaults={vaultsPort} dense={dense} />}
      {loading ? (
        // Rows where the rows will be, rather than the word "Loading…" over an
        // empty sidebar — the tree is the first thing on screen, so a blank one
        // is what makes the whole window look broken.
        <div className={cn("space-y-1.5", dense && "px-2")} aria-busy="true">
          <span className="sr-only">Loading documents…</span>
          {["w-4/5", "w-3/5", "w-11/12", "w-2/3", "w-3/4", "w-1/2"].map((w, i) => (
            <div key={i} className="flex items-center gap-2" aria-hidden>
              <div className="size-4 shrink-0 animate-pulse rounded bg-muted" />
              <div className={cn("h-3.5 animate-pulse rounded bg-muted/70", w)} />
            </div>
          ))}
        </div>
      ) : docs.length === 0 && syncing ? (
        // Empty AND syncing is not empty — it is the first seconds of a mount.
        // Saying "Nothing in this vault yet. Create a document to start." while
        // hundreds of files upload is the single most misleading thing this tree
        // can say, and it is what a new vault showed for its entire first pass.
        <SyncingRows syncing={syncing} dense={dense} />
      ) : loadError && docs.length === 0 ? (
        <div className={cn("space-y-2 text-sm", dense && "px-2")}>
          <p className="text-muted-foreground">Couldn&rsquo;t load this vault&rsquo;s documents.</p>
          <button
            type="button"
            onClick={() => {
              setLoadError(false);
              setLoading(true);
              setReloadNonce((n) => n + 1);
            }}
            className="rounded-md border px-2 py-1 text-xs hover:bg-muted"
          >
            Try again
          </button>
        </div>
      ) : docs.length === 0 && sections.length === 0 ? (
        <p className={cn("text-sm text-muted-foreground", dense && "px-2")}>
          {readOnly
            ? "Nothing shared with you yet."
            : vaultId
              ? "Nothing in this vault yet. Create a document to start."
              : "No documents yet. Create one to start."}
        </p>
      ) : (
        // Dropping on the list background moves the item to the vault root, which is Knowledge where there are sections.
        <ul
          data-doc-list
          className={cn(
            dense ? "quiet-scrollbar min-h-0 flex-1 overflow-y-auto" : "divide-y rounded-lg border",
            dropTarget === "" && (dense ? "bg-primary/10" : "ring-2 ring-primary"),
            busy && "opacity-60"
          )}
          onDragOver={(e) => {
            e.preventDefault();
            setDropTarget("");
          }}
          onDragLeave={() => setDropTarget((t) => (t === "" ? null : t))}
          onDrop={(e) => {
            e.preventDefault();
            onDropOn(hasDream ? KNOWLEDGE_KEY : "");
          }}
        >
          {sections.length > 0 ? sections.map((s) => sectionRows(s.section, s.node)) : nodes(root, 0)}
          {/* Still arriving — under what is already here, so the list reads as
              growing rather than as finished-but-short. */}
          {syncing && (
            <li className={cn(dense ? "pt-1" : "px-3 py-2")}>
              <SyncingRows syncing={syncing} dense={dense} rows={2} />
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/**
 * "More is coming, and here is how much."
 *
 * Skeleton rows plus a count, shown BELOW whatever has already landed. A mount
 * adopts one document per network round trip — hundreds of files is minutes —
 * and without this the tree looked finished the moment it had anything at all.
 */
/**
 * "Shared with me" on the desktop: whether these documents are also a folder on
 * this machine — the Shared Vault (docs/shared-vault.md) — and the one action
 * when they are not. The folder is proposed at ~/Markbase/shared by the host;
 * the daemon lays the documents out by owner, read-only where you may only read.
 */
function SharedVaultRow({ vaults, dense }: { vaults: VaultsPort; dense: boolean }) {
  const { dirs, supported, refresh } = useMountedVaults();
  const [mounting, setMounting] = useState(false);
  if (!supported) return null;
  const dir = dirs[SHARED_SCOPE];
  const mount = async (): Promise<void> => {
    setMounting(true);
    try {
      const res = await vaults.mount(SHARED_SCOPE, "Shared Vault", false);
      if (!res.ok && !res.canceled) alert(res.error ?? "Couldn't sync the shared documents to a folder.");
      await refresh();
    } finally {
      setMounting(false);
    }
  };
  return (
    <div className={cn("mb-2 text-xs text-muted-foreground", dense && "px-2")}>
      {dir ? (
        <span className="flex items-center gap-1.5" title={dir}>
          <FolderSync className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">Synced to {dir}</span>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => void mount()}
          disabled={mounting}
          className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 hover:bg-muted disabled:opacity-50"
        >
          {mounting ? <Loader2 className="size-3.5 animate-spin" /> : <FolderSync className="size-3.5" />}
          Sync shared documents to a folder
        </button>
      )}
    </div>
  );
}

function SyncingRows({
  syncing,
  dense,
  rows = 4,
}: {
  syncing: { done: number; total: number };
  dense?: boolean;
  rows?: number;
}) {
  const widths = ["w-4/5", "w-3/5", "w-11/12", "w-2/3"];
  return (
    <div className={cn("space-y-1.5", dense && "px-2")} aria-live="polite">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-2" aria-hidden>
          <div className="size-4 shrink-0 animate-pulse rounded bg-muted" />
          <div className={cn("h-3.5 animate-pulse rounded bg-muted/70", widths[i % widths.length])} />
        </div>
      ))}
      <p className="pt-1 text-xs text-muted-foreground">
        Syncing this folder — {syncing.done.toLocaleString()} of{" "}
        {syncing.total.toLocaleString()} files
      </p>
    </div>
  );
}
