"use client";

import { createContext, useContext, type ReactNode } from "react";
import { HOSTED_AGENT_NAME, type HostedAllowance } from "@markbase/shared/docs";
import type { FileFacts, Look } from "@markbase/agent/core/files";
import type { Permission } from "@markbase/agent/core/permissions";
import type { AgentReadiness, ChatAgent, ChatSessionMeta, ChatTurn, InstalledAgent, StreamChunk } from "@markbase/agent";

// What the documents surface needs from the machine it is running on.
//
// Some of what this surface does cannot be done from a web page: mount a vault
// to a folder, run Claude in that folder, write a loose `.md` file back to disk,
// serve a document's CRDT from a snapshot on disk, follow a `file://` link. The
// desktop shell can do all of it, through its preload bridge; a browser can do
// none of it. The components used to find out which they were in by reading
// the shell's bridge off the window, which pinned every one of them to the
// shape of one shell's global — and made the question "what does this
// component need from its host" unanswerable without grepping for the global.
//
// Now they ask for these. Each port is the slice one concern needs, named for
// the concern rather than the process on the other end; a port that is `null`
// means the host has nothing to offer for it, and the component behaves as the
// web always has. The shell builds the set once (apps/app's dashboard page
// assembles it from the bridge; apps/web passes `browserDocsPorts`) and hands
// it to DocsShell, which provides it to everything beneath — the same seam as
// DocsRouting and the navigation port, for the same reason.

/** A loose markdown file a desktop window was opened on. */
export interface LocalFile {
  path: string;
  dir: string;
  name: string;
  content: string;
  /** Set instead of content when the file could not be read. */
  error?: string;
  /** With `error`: the host's error code (EPERM, ENOENT, …), when the failure
   *  had one. EPERM on a Mac is a read the system refused — the file is in
   *  another app's data — which the window explains rather than prints. */
  errorCode?: string;
  /** Set when the file could not be watched: edits made elsewhere will not show. */
  watchError?: string;
}

/** How a write back to that file went. A value rather than a rejection, so the
 *  message arrives as the host wrote it. */
export type LocalSaveResult = { ok: true } | { ok: false; error: string };

export interface MountResult {
  ok: boolean;
  /** Where the vault was mounted, when ok. */
  dir?: string;
  /** The user dismissed the folder picker. */
  canceled?: boolean;
  /** Why it was not mounted (e.g. the folder overlaps another vault), for the
   *  window to show. The host shows no dialog of its own. */
  error?: string;
}

/** Where a vault would go, whether it may, and how much is already there. */
export interface FolderCheck {
  /** The folder it would use: the one asked about, or the host's default. */
  dir?: string;
  /** Why it may not, said for a person. */
  refused?: string;
  /** Markdown files already in that folder, which mounting would upload. */
  markdown?: number;
}

/** Above this many markdown files, mounting a folder asks first (the CLI's
 *  threshold too: a source repository or a home directory looks like this). */
export const ADOPT_CONFIRM_AT = 50;

/** How far a vault's first sync has got. */
export interface VaultProgress {
  vaultId: string;
  phase: "opening" | "adopting";
  done: number;
  total: number;
}

/** A vault folder on this machine. */
export interface MountedVault {
  vaultId: string;
  /** Absent on older desktop builds; the folder's name is the next best. */
  name?: string;
  dir: string;
}

/** One document, as the vault folder on disk knows it. */
export interface VaultIndexEntry {
  id: string;
  title: string;
  path: string | null;
  /** The file it occupies in the vault — differs from `path` on a name clash. */
  file: string;
  version: number;
  updated_at: string;
  /** The opening prose, for the preview under the title. Absent when there is none. */
  excerpt?: string;
}

/** A file in a vault folder that a free limit keeps from being synced. */
export interface NotSyncedFile {
  path: string;
  /** Why, in the API's own sentence. */
  reason: string;
}

/** What the vault folder on disk knows about itself. */
export interface VaultIndex {
  version: 1;
  vaultId: string;
  updatedAt: string;
  docs: VaultIndexEntry[];
  /** Files that are only on this computer. Absent when there are none. */
  notSynced?: NotSyncedFile[];
}

export type RefreshState = "start" | "done" | "failed";

/** The outcome of asking the host to do something it may refuse. */
export interface Outcome {
  ok: boolean;
  error?: string;
}

/**
 * Open a URL outside the surface.
 *
 * An http(s) address goes to the browser; a `file://` link to whatever the
 * machine uses for that file. A page served over http: cannot follow a file:
 * link itself, so on the desktop this is the only route local links have.
 */
export interface LinksPort {
  openExternal(url: string): void;
  /**
   * The address of the Markbase these documents live on — its MCP server and
   * published pages hang off it. A browser page IS that address
   * (window.location.origin); the desktop's pages are markbase://app, so it
   * asks the app which instance it is on. Absent means the page's own origin.
   */
  siteOrigin?(): Promise<string>;
}

/**
 * The vault folders on this machine. Null in a browser, which has none: the
 * vault list then shows no local/cloud distinction, offers no Mount or
 * Unmount, and New Vault takes only a name.
 */
export interface VaultsPort {
  /** Which vaults are mounted as folders here, and where. */
  mounted(): Promise<MountedVault[]>;
  /**
   * Vault ids deliberately unmounted here, which the surface hides. Distinct
   * from "not mounted here": a vault made elsewhere and never brought onto this
   * machine is absent from this list and stays visible, or there would be no
   * way to mount it. Mounting clears the record.
   */
  unmounted(): Promise<string[]>;
  /** Pick a local folder and mount an already-created cloud vault to it. */
  mount(
    vaultId: string,
    name: string,
    isFirstVault: boolean,
    /** A folder already chosen with `chooseFolder`; omit to pick one now. */
    dir?: string,
    /**
     * The person agreed, in the window, to upload a folder that already holds
     * more than ADOPT_CONFIRM_AT markdown files. Without it such a folder is
     * not mounted: the host never asks with a dialog of its own.
     */
    adopt?: boolean
  ): Promise<MountResult>;
  /** Stop syncing a vault here. The folder and its files stay where they are. */
  unmount(vaultId: string): Promise<Outcome>;
  /**
   * May a new vault called `name` live in `dir` — or, with no `dir`, in the
   * host's default folder for it? Answers the folder Create will use, or why
   * it cannot. Asked before the vault is created, so a taken folder — the
   * default one included — is refused while there is still nothing to undo.
   */
  checkFolder(name: string, dir?: string, vaultId?: string): Promise<FolderCheck>;
  /** The operating system's folder picker, on its own. `refused`: why the
   *  folder picked may not hold this vault — for the window to say. */
  chooseFolder(
    name?: string,
    isFirstVault?: boolean
  ): Promise<{ dir?: string; canceled?: boolean; refused?: string }>;
  /** Whether this machine has been offered to keep a vault as files — once per
   *  machine, answered or not. */
  firstMountOffered(): Promise<boolean>;
  markFirstMountOffered(): Promise<void>;
  /** The app menu's "Mount a Vault…": the window shows the vault picker.
   *  Returns an unsubscribe. */
  onMountRequest(cb: () => void): () => void;
  /** What the vault folder knows about itself; null when it isn't mounted here
   *  or has never synced. */
  index(vaultId: string): Promise<VaultIndex | null>;
  /** How far a vault's first sync has got. Returns an unsubscribe. */
  onProgress(cb: (p: VaultProgress) => void): () => void;
  /** A vault's document SET changed here — a file adopted, a document moved — or
   *  which of its files are not synced.
   *  Returns an unsubscribe. */
  onDocsChanged(cb: (p: { vaultId: string }) => void): () => void;
  /**
   * The set of vaults mounted on this machine changed — one was mounted,
   * unmounted, reconnected or retired, from ANY surface: the native Vaults
   * menu, the first-run offer, the tray, the CLI, not only this window. The
   * list read `mounted()` once; without this a vault mounted through a native
   * dialog stayed "cloud only" in the switcher until something re-rendered it.
   * Absent on older desktop builds. Returns an unsubscribe.
   */
  onMountsChanged?(cb: () => void): () => void;
}

/** A file that goes with a message, made ready for an agent (agent-files.ts). */
export interface AgentFile extends Omit<FileFacts, "path" | "textPath" | "pictures"> {
  file: File;
  /** What of it can be looked at: a picture, or a video's stills. */
  looks: Look[];
  /** The text of a PDF, or of a text file. */
  text?: string;
  /** A small picture of it, for the panel. */
  preview?: string;
}

/** A turn in a vault, streamed back. */
export interface AgentChatPort {
  start(
    sessionId: string,
    /** `message` is what they typed; `prompt` has what goes with it too. No `agent` is Claude. */
    params: { prompt: string; message: string; vaultId: string; docId?: string; docPath?: string; resume?: string; agent?: ChatAgent; files?: AgentFile[] }
  ): Promise<Outcome>;
  cancel(sessionId: string): void;
  /** The panel is closing for good — end the process holding its conversation. */
  close(sessionId: string): void;
  onChunk(sessionId: string, cb: (chunk: StreamChunk) => void): () => void;
  onEnd(sessionId: string, cb: (result: Outcome) => void): () => void;
}

/** Persisted conversations: the vault's `.chat/` index, and the transcript
 *  read back from the agent's own store on reopen. */
export interface AgentSessionsPort {
  list(vaultId: string, docId?: string): Promise<ChatSessionMeta[]>;
  get(vaultId: string, id: string): Promise<ChatSessionMeta | null>;
  save(vaultId: string, meta: ChatSessionMeta): Promise<void>;
  delete(vaultId: string, id: string): Promise<void>;
  transcript(vaultId: string, sessionId: string, agent?: ChatAgent): Promise<ChatTurn[] | null>;
  /** A conversation went on while no panel had it open: another agent's answer came. By the agent's own session id. */
  onGrown?(cb: (sessionId: string) => void): () => void;
}

/** The agents the person installed on this machine, which can chat here beside Claude. */
export interface InstalledAgentsPort {
  readiness(agent: InstalledAgent): Promise<AgentReadiness>;
}

/** What each agent may reach on this computer beside the vaults (@markbase/agent/core/permissions). */
export interface AgentPermissionsPort {
  /** What is on, by agent; null where nothing can hold them to it. */
  get(): Promise<Record<ChatAgent, Permission[]> | null>;
  /** Turning something off stops what the agent is doing. */
  set(agent: ChatAgent, permission: Permission, on: boolean): Promise<Outcome>;
}

/** Whether what the person says with the agents on this computer is also kept in a vault of theirs. Off until they turn it on. */
export interface ConversationCopiesPort {
  on(): Promise<boolean>;
  set(on: boolean): Promise<Outcome>;
}

/** How a sign-in to Claude is going. */
export type AgentSignInEvent =
  /** A page that ends with a code to paste, for when the browser does not come back by itself. */
  | { type: "url"; url: string }
  /** It can take that code now. */
  | { type: "needs-code" }
  /** The code pasted was not this sign-in's, which goes on waiting. */
  | { type: "bad-code"; error: string }
  | { type: "output"; text: string }
  | { type: "done"; ok: boolean; error?: string }
  /** They signed out, from the app's Settings. */
  | { type: "signed-out" };

/** Signing in to Claude from the page, for the onboarding's connect step and the chat. One sign-in runs at a time. */
export interface AgentSignInPort {
  status(): Promise<{ loggedIn: boolean; error?: string }>;
  /** Opens the browser, which comes back by itself: "done". "subscription" bills a Claude plan, "console" the API. */
  start(mode: "subscription" | "console"): void;
  submitCode(code: string): void;
  cancel(): void;
  onEvent(cb: (event: AgentSignInEvent) => void): () => void;
}

/** What an account has left of Markbase's own agent, as the server last said. */
export interface HostedAgentPort {
  current(): HostedAllowance | null;
  onChange(cb: () => void): () => void;
  read(vaultId: string): Promise<void>;
}

/**
 * An agent that can chat beside the documents: Claude on this machine, or
 * Markbase's own on the website (hosted-agent-port.ts). Null where there is
 * neither: the Claude tab then says the chat needs the desktop app. For what
 * only one on this machine can do, ask for `localAgent(agent)`.
 */
export interface AgentPort {
  /** Set when it is Markbase's own, which answers a few requests for each account. */
  hosted?: HostedAgentPort;
  /** Whether Claude is signed in, and signing in to it. */
  signIn: AgentSignInPort;
  /** Open an external agent app (Codex, Cursor, …) in the vault's folder. */
  open(agentId: string, vaultId: string, docId?: string): Promise<Outcome>;
  chat: AgentChatPort;
  sessions: AgentSessionsPort;
  /** Set where Codex and Grok can run too. Ask with `useTabAgent` (agent-tabs.ts). */
  installed?: InstalledAgentsPort;
  /** Set on a Mac, which holds them to it. */
  permissions?: AgentPermissionsPort;
  /** Absent in a desktop app from before it could. */
  copies?: ConversationCopiesPort;
}

/** The agent on this machine, which has a sign-in and opens other apps; null for Markbase's own. */
export const localAgent = (agent: AgentPort | null): AgentPort | null => (agent?.hosted ? null : agent);

/** What the panel is called. */
export const agentTitle = (agent: AgentPort | null): string => (agent?.hosted ? HOSTED_AGENT_NAME : "Claude Code");

/**
 * A host menu that claims the tab keys (⌘T, ⌘W, ⌘⇧T, ⌘⌥←/→, ⌃Tab, ⌃⇧Tab)
 * before the page sees them, and sends them on as commands — "newTab",
 * "closeTab", "reopenClosedTab", "back", "forward", "nextTab", "prevTab".
 * Null where the page owns its own keys.
 */
export interface TabMenuPort {
  onCommand(cb: (command: string) => void): () => void;
}

/**
 * A document's CRDT served by the host from a snapshot on disk, so opening
 * one does not wait on the network. Null in a browser, where the cloud is
 * asked directly. Yjs state is binary; it crosses as bytes both ways.
 */
export interface CrdtPort {
  load(docId: string): Promise<Uint8Array | null>;
  /** Whether the host already holds this document's snapshot. */
  has(docId: string): Promise<boolean>;
  save(docId: string, bytes: Uint8Array): Promise<void>;
  /** Ask the cloud, past the disk, for a snapshot newer than the host has passed on; null when there is none. */
  loadNewer(docId: string): Promise<Uint8Array | null>;
  /** The host has a newer snapshot of a document — a stale cache catching up,
   *  or an edit made elsewhere that its poll of the API found. Applied as an
   *  ordinary update; a whole snapshot merges. Returns an unsubscribe. */
  onUpdate(docId: string, cb: (update: Uint8Array) => void): () => void;
  /** Where a document's cloud refresh has got to. Returns an unsubscribe. */
  onRefresh(docId: string, cb: (state: RefreshState) => void): () => void;
}

/**
 * The file a window was opened on, for the loose-file editor (see
 * local-file-crdt.ts). No path crosses: the host writes to the file the window
 * was opened on and nothing else. Null everywhere but that window.
 */
export interface LocalFilePort {
  save(content: string): Promise<LocalSaveResult>;
  /** Read the window's file again — after a refused read was allowed in
   *  System Settings. Null when there is no file window to read for. */
  retry(): Promise<LocalFile | null>;
  /** Pick a file in the system's Open dialog, in place of one the host could
   *  not read: a file the person chose is one the system lets through. Null
   *  when the dialog was dismissed, or the window has a readable file already. */
  choose(): Promise<LocalFile | null>;
  /** System Settings, at the pane where the host is allowed to read files. */
  openPrivacySettings(): void;
  /** Show or clear the unsaved dot in the window's title bar. */
  setEdited(edited: boolean): void;
  /** The file changed on disk under the window — not by us. Returns an unsubscribe. */
  onChanged(cb: (file: LocalFile) => void): () => void;
  /** The window is closing: write what is unsaved and report how it went. */
  onFlush(cb: () => Promise<LocalSaveResult>): () => void;
}

/** A shared document edited here without the right to — see docs/shared-vault.md. */
export interface LocalFork {
  docId: string;
  /** Where it is in the Shared Vault folder. */
  path: string;
  title: string;
  /** When the fork was first noticed. */
  since: string;
}

/**
 * The Shared Vault's forks on this machine: documents shared read-only whose
 * file was edited anyway. The daemon keeps those edits as a live fork — merged
 * with what the cloud sends, never sent up — and this is how the surface
 * shows them and offers the ways out. Null in a browser, and on a machine with
 * no Shared Vault mounted.
 */
export interface ForksPort {
  list(): Promise<LocalFork[]>;
  /** Both texts, for a comparison. Null once the fork is gone. */
  compare(docId: string): Promise<{ cloud: string; local: string; path: string; title: string } | null>;
  /** Drop the local edits: the file is the cloud's again. */
  discard(docId: string): Promise<Outcome>;
  /** Save the local text as a new document in one of the person's own vaults, then discard. */
  keepCopy(docId: string, vaultId: string): Promise<Outcome & { docId?: string }>;
  /** The set of forks changed. Returns an unsubscribe. */
  onChanged(cb: (forks: LocalFork[]) => void): () => void;
}

/**
 * Whether the onboarding has anything to say about opening markdown files
 * with the host app. "ask": another app opens them, offer to take over.
 * "already": this app does, say so once. "skip": nothing — not a packaged
 * Mac app, or this machine has answered before.
 */
export type DefaultOpenerStatus = "ask" | "already" | "skip";

/**
 * Being the machine's default app for markdown files. Null in a browser,
 * which opens nothing from disk. A step of the desktop's onboarding, after the vault.
 */
export interface DefaultOpenerPort {
  status(): Promise<DefaultOpenerStatus>;
  /** The person answered the step, whatever the answer: never ask this machine again. */
  markAnswered(): Promise<void>;
  /**
   * Make the host the default. True when the system took it. macOS may ask the
   * person to confirm, and this answers only after they do (or after minutes
   * without one), so never leave them waiting on it with no way on.
   */
  accept(): Promise<boolean>;
}

/** Everything the documents surface may ask its host for. */
export interface DocsPorts {
  links: LinksPort;
  vaults: VaultsPort | null;
  agent: AgentPort | null;
  tabMenu: TabMenuPort | null;
  crdt: CrdtPort | null;
  localFile: LocalFilePort | null;
  forks: ForksPort | null;
  defaultOpener: DefaultOpenerPort | null;
}

/**
 * The browser's answer: links open in a new tab, and there is nothing local.
 * What the web shell passes, and what a component gets when no shell has
 * provided anything — a page with no provider above it is a browser page.
 */
export const browserDocsPorts: DocsPorts = {
  links: {
    openExternal(url) {
      window.open(url, "_blank", "noopener,noreferrer");
    },
  },
  vaults: null,
  agent: null,
  tabMenu: null,
  crdt: null,
  localFile: null,
  forks: null,
  defaultOpener: null,
};

const DocsPortsContext = createContext<DocsPorts | null>(null);

export function DocsPortsProvider({ value, children }: { value: DocsPorts; children: ReactNode }) {
  return <DocsPortsContext.Provider value={value}>{children}</DocsPortsContext.Provider>;
}

/**
 * The host's ports. `browserDocsPorts` when no shell supplied any.
 *
 * Falling back rather than throwing, unlike the navigation port: a browser
 * needs nothing provided to be a browser, and the published and shared pages
 * mount an editor with no shell around it at all.
 */
export function useDocsPorts(): DocsPorts {
  return useContext(DocsPortsContext) ?? browserDocsPorts;
}
