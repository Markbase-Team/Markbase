"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AssistantRuntimeProvider, useExternalStoreRuntime, type AppendMessage, type ThreadComposerRuntime } from "@assistant-ui/react";
import { Clock3, History, Loader2, SquarePen, TextSelect, X, type LucideIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@markbase/ui/dropdown-menu";
import type { ChatSessionMeta, ChatTurn as Turn, UsageInfo } from "@markbase/agent";
import { CHAT_AGENT_NAMES, type ChatAgent } from "@markbase/agent/core/agents";
import { applyChunk } from "@markbase/agent/core/turns";
import { toast } from "sonner";
import { cn } from "@markbase/ui/utils";
import { useLatest } from "@markbase/ui/latest-ref";
import { AgentComposer, AgentThread, AnsweringAgent, composerButtonCls as iconBtnCls, FailureNotice, FileDrop, Fixes, type FailureFixes, messageOf } from "./agent-chat-thread";
import { agentEdits, type AgentEdit } from "./agent-follow";
import { fileAdapter, filesOf } from "./agent-files";
import { chatAgentIcon } from "./agent-launcher";
import { AgentNotReady } from "./agent-not-ready";
import { AgentTasks } from "./agent-tasks";
import { goToAgent, noteAgentTab, openAgentTab, selectAgentTab, setTabAgent, tabWithSession, useTabAgent } from "./agent-tabs";
import { useAgentReadiness } from "./chat-agent";
import {
  clearCurrentSession,
  getCurrentSession,
  invalidateTranscript,
  loadTranscript,
  setCurrentSession,
  subscribeCurrentSession,
} from "./agent-session-store";
import { Button } from "@markbase/ui/button";
import { MAC_DOWNLOAD_URL } from "@markbase/shared/downloads";
import { isDesktopApp } from "@markbase/shared/host";
import { ClaudeSignInDialog, useClaudeSignedIn } from "./claude-sign-in";
import { HostedClosed, useHostedAllowance } from "./hosted-agent";
import { useDocsPorts, type AgentFile } from "./ports";
import { FIRST_DOCUMENT_BRIEF, firstDocumentAnswered, firstDocumentChunk, takeFirstAsk, useFirstDocument } from "./first-document";
import { FirstChanges, OtherAgents } from "./first-ask";

// The native agent chat, docked on the right of the workspace. On desktop it
// drives the agent through the host's AgentPort (see ports.tsx) — the Agent SDK
// running in the vault's local folder — the same conversation a human would
// have in the CLI. Chunks arrive on a stream keyed by a per-dock session id;
// each turn resumes the prior provider session (captured from `usage`).
//
// This holds the conversation: its turns, the queue, the session. How it looks
// is assistant-ui's, in agent-chat-thread.tsx, which reads the turns through
// the runtime made below and keeps nothing of its own but the text being typed.

/** A new vault's folder can still be on its way when the first ask is sent: how long to wait for it. */
const MOUNT_WAIT_MS = 30_000;
const MOUNT_RETRY_MS = 500;
/** A conversation with Markbase's own agent is shown again to someone who comes back within this long. */
const RESUME_WITHIN_MS = 24 * 60 * 60_000;

let turnSeq = 0;
// Not `t1`: a transcript read back numbers its turns that way, and goes on here.
const nextTurnId = () => `new-${++turnSeq}`;

/** What a person sends: words, files, or both. */
interface Message {
  text: string;
  files: AgentFile[];
}

const NO_FILES: AgentFile[] = [];

/** What a message is called where only words fit: a title, a chip. */
const titleOf = ({ text, files }: Message): string => text || files.map((f) => f.name).join(", ");

/** What a conversation saved without its first message is called. */
const UNTITLED = "Untitled chat";

/** What was first asked in a conversation, to call it by. */
const firstAsked = (turns: readonly Turn[]): string | undefined =>
  turns.find((t) => t.role === "user")?.blocks.flatMap((b) => (b.kind === "text" ? [b.text] : b.kind === "file" ? [b.name] : [])).at(-1);

/** A one-line preview of the selected text for the composer chip. */
function selectionLabel(quote: string): string {
  const oneLine = quote.replace(/\s+/g, " ").trim();
  return oneLine.length > 48 ? `${oneLine.slice(0, 48)}…` : oneLine;
}

/** Frame the highlighted text as context for the agent, as a markdown blockquote
 *  (robust against code fences in the selection) tagged with the file it's from. */
function selectionContext(quote: string, docPath?: string): string {
  const where = docPath ? ` from \`${docPath}\`` : "";
  const block = quote
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `The user highlighted this text${where}:\n\n${block}`;
}

/** A compact timestamp for the history list (client-only, so localized is fine). */
function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function AgentChatDock({
  vaultId,
  docId,
  docPath,
  agentName,
  selection,
  onOpenFile,
  onEdit,
  embedded = false,
  tabId = vaultId,
  shown = true,
  bar,
}: {
  vaultId: string;
  docId?: string;
  docPath?: string;
  agentName: string;
  /** The live text selection in the document editor, if any. When present it's
   *  offered as a removable chip in the composer and attached to the next message
   *  (Claudian-style), so the agent sees exactly what the user highlighted. */
  selection?: { quote: string } | null;
  /** Jump to a file the agent references (a tool's file_path, or a doc path in its
   *  prose) — resolves against the vault and opens it as a tab. */
  onOpenFile?: (path: string, opts?: { newTab: boolean }) => void;
  /** The agent shown is changing this document; null when it failed to, or begins another run. */
  onEdit?: (edit: AgentEdit | null) => void;
  /** Rendered inside the doc panel (one right section) rather than as its own
   *  bordered column — drop the left border the panel already provides. */
  embedded?: boolean;
  /** The panel's tab this conversation is in (agent-tabs.ts). */
  tabId?: string;
  /** Whether that tab is the one shown. */
  shown?: boolean;
  /** The end of the line of tabs, where there are tabs: it then has no header of its own. Null until it is there. */
  bar?: HTMLElement | null;
}) {
  const isDesktop = isDesktopApp();
  const [turns, setTurns] = useState<Turn[]>([]);
  // Which conversation is shown, counted: another one starts at its own end.
  const [conversation, setConversation] = useState(0);
  const showAnother = useCallback(() => setConversation((n) => n + 1), []);
  // The editor selection is offered as a composer chip until the user removes it
  // or sends with it attached; `dismissedQuote` remembers which selection was
  // dropped so a NEW selection reappears while the dismissed one stays hidden.
  const [dismissedQuote, setDismissedQuote] = useState<string | null>(null);
  const activeSelection =
    selection && selection.quote.trim() && selection.quote !== dismissedQuote ? selection : null;
  const [running, setRunning] = useState(false);
  // Messages typed while a run was in flight, sent in order as it frees up.
  const [queue, setQueue] = useState<(Message & { id: string })[]>([]);
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  /** Put a message back into the box, unless something has been written there since. */
  const giveBack = useRef<(message: Message) => void>(() => {});

  // One IPC channel id for this dock's lifetime; the provider session id is
  // captured from `usage` chunks and passed as `resume` so each turn continues.
  // useId, not a clock and a random number: React already guarantees one id per
  // component instance, and generating it during render made the render impure —
  // two things that produce a different answer every time they are called.
  // Colons are stripped because the channel name is itself colon-delimited.
  const sessionId = `chat-${useId().replace(/:/g, "")}`;
  const providerSessionRef = useRef<string | null>(null);
  // `running` as a ref: the adopt effect awaits an IPC call and must read the
  // value as it is when the reply lands, not as it was when the effect ran.
  const runningRef = useRef(false);
  // The run answering the first screen's ask, which the canvas follows (./first-document).
  const firstRunRef = useRef(false);
  const endFirstRun = useCallback((failed?: string) => {
    if (!firstRunRef.current) return;
    firstRunRef.current = false;
    firstDocumentAnswered(failed);
  }, []);
  /** What to send again, when it failed. The first screen's ask is tried again on the canvas. */
  const [again, setAgain] = useState<(Message & { first: boolean }) | null>(null);
  // Null where there is no agent: the panel then says the chat needs the desktop app.
  const { agent, links } = useDocsPorts();
  // Signed out, there is nobody to send to: the panel offers the sign-in instead.
  const allowance = useHostedAllowance(agent, vaultId);
  const { signedIn, lost } = useClaudeSignedIn(agent);
  const [signingIn, setSigningIn] = useState(false);
  // Who the conversation is with, and until a run ends, who is answering.
  const chosen = useTabAgent(agent, vaultId, tabId);
  const [answering, setAnswering] = useState<ChatAgent>(chosen);
  const talkingTo = running ? answering : chosen;
  const talkingToName = CHAT_AGENT_NAMES[talkingTo];
  /** Whose the conversation shown is; null before anything is said. */
  const conversationAgentRef = useRef<ChatAgent | null>(null);
  const { readiness, ask: askReadiness } = useAgentReadiness(agent, talkingTo);
  const readinessLost = useLatest(askReadiness);
  const signedOut = talkingTo === "claude" && signedIn === false;
  const notReady = readiness === null || readiness === "ready" ? null : readiness;
  /** There is nobody to send to. */
  const nobody = signedOut || notReady !== null;
  const signInLost = useLatest(lost);
  // Read when a turn ENDS, not when the subscription below was made. The panel
  // follows you between documents (the workspace hosts one for all of them), so
  // the document changes under a live conversation — and it must not be a
  // dependency of that subscription, whose cleanup closes the Claude process.
  const docIdRef = useLatest(docId);
  // The same for who hears of its edits: only of the tab in view.
  const onEditRef = useLatest(shown ? onEdit : undefined);

  // Persistence (the `.chat/` index). A stable record id (ours, set on the first
  // captured provider session id) is kept separate from providerSessionRef (the
  // Claude resume handle). These are refs so the end-of-turn handler sees the
  // latest without re-subscribing. `sessions` backs the history menu.
  const recordIdRef = useRef<string | null>(null);
  const createdAtRef = useRef<string | null>(null);
  const firstPromptRef = useRef<string>("");
  const [sessions, setSessions] = useState<ChatSessionMeta[]>([]);
  const [loadingSession, setLoadingSession] = useState(false);

  // Persistent subscription for this dock: chunks fold into the running turn, the
  // end event clears the running flag (and surfaces a fatal error if the run died).
  useEffect(() => {
    if (!agent) return;
    const editIn = agentEdits();
    const offChunk = agent.chat.onChunk(sessionId, (chunk) => {
      if (chunk.type === "usage" || chunk.type === "session") {
        if (chunk.type === "usage") setUsage(chunk.usage);
        if (chunk.sessionId) {
          providerSessionRef.current = chunk.sessionId;
          // First provider id becomes our stable record id (Claudian-style split).
          if (!recordIdRef.current) recordIdRef.current = chunk.sessionId;
        }
        return;
      }
      const edit = editIn(chunk);
      // The canvas follows the first screen's run by itself.
      if (firstRunRef.current) firstDocumentChunk(chunk);
      else if (edit !== undefined) onEditRef.current?.(edit);
      // Another agent's answer came: this conversation goes on by itself.
      if (chunk.type === "user_message_start") {
        runningRef.current = true;
        setAnswering(conversationAgentRef.current ?? "claude");
        setRunning(true);
      }
      setTurns((prev) => applyChunk(prev, chunk));
    });
    const offEnd = agent.chat.onEnd(sessionId, (result) => {
      runningRef.current = false;
      const failed = result.ok ? undefined : (result.error ?? "The agent run failed.");
      endFirstRun(failed);
      setRunning(false);
      if (failed !== undefined) {
        setFatal(failed);
        return;
      }
      // Persist the session index (metadata only — the SDK owns the transcript).
      const id = recordIdRef.current;
      const provider = providerSessionRef.current;
      if (id && provider) {
        const now = new Date().toISOString();
        const createdAt = createdAtRef.current ?? now;
        // The conversation just grew, so a cached copy of its transcript is short
        // by a turn — and this is the conversation other docks will adopt.
        invalidateTranscript(vaultId, provider);
        const whose = conversationAgentRef.current ?? "claude";
        setCurrentSession(tabId, {
          agent: whose,
          recordId: id,
          providerSessionId: provider,
          createdAt,
          firstPrompt: firstPromptRef.current,
        });
        // ADD this doc rather than replace: one conversation can span documents,
        // which is the whole point of it travelling with you. Writing
        // `[docId]` each time meant the link only ever remembered the last one.
        void (async () => {
          const held = await agent.sessions.get(vaultId, id).catch(() => null);
          const docIds = new Set(held?.docIds ?? []);
          const onDoc = docIdRef.current;
          if (onDoc) docIds.add(onDoc);
          await agent.sessions.save(vaultId, {
            id,
            agent: whose,
            sessionId: provider,
            vaultId,
            docIds: [...docIds],
            title: firstPromptRef.current.slice(0, 80) || UNTITLED,
            createdAt,
            updatedAt: now,
            preview: firstPromptRef.current.slice(0, 140),
          });
        })();
      }
    });
    return () => {
      offChunk();
      offEnd();
      runningRef.current = false;
      endFirstRun();
      // The panel is going away, and its CLI is a process holding this
      // conversation open. Nothing else will notice it is unwanted.
      agent.chat.close(sessionId);
    };
    // Not `docId`: moving to another document is not the panel going away.
  }, [agent, sessionId, vaultId, tabId, docIdRef, onEditRef, endFirstRun]);

  /**
   * Follow the tab's current conversation.
   *
   * Runs on mount and whenever the current session changes, so opening another
   * document, or coming back to the Claude tab, continues what you were saying
   * instead of starting again. Skipped while this dock is mid-run — nothing may
   * replace a conversation that is still streaming into it.
   */
  useEffect(() => {
    if (!agent) return;
    let dropped = false;
    let looked = false;
    // Markbase's own goes on while the page is closed: they come back to what it said.
    const resumeHosted = async (): Promise<void> => {
      if (!agent.hosted || looked) return;
      looked = true;
      const [last] = await agent.sessions.list(vaultId).catch(() => []);
      if (dropped || !last || Date.now() - Date.parse(last.updatedAt) > RESUME_WITHIN_MS) return;
      // They have begun something since.
      if (getCurrentSession(tabId) || runningRef.current || providerSessionRef.current) return;
      setCurrentSession(tabId, { recordId: last.id, providerSessionId: last.sessionId, createdAt: last.createdAt, firstPrompt: last.title });
    };
    const adopt = async (): Promise<void> => {
      const held = getCurrentSession(tabId);
      if (!held) return void (await resumeHosted());
      // Already showing it. Turn-by-turn growth arrives over the chunk stream;
      // reloading here would fight it.
      if (held.providerSessionId === providerSessionRef.current) return;
      if (runningRef.current) return;
      const past = await loadTranscript(vaultId, held.providerSessionId, (v, id) =>
        agent.sessions.transcript(v, id, held.agent)
      );
      if (dropped || runningRef.current) return;
      // Re-check: the user may have started something else while we fetched.
      if (getCurrentSession(tabId)?.providerSessionId !== held.providerSessionId) return;
      conversationAgentRef.current = held.agent ?? "claude";
      setTabAgent(vaultId, tabId, conversationAgentRef.current);
      providerSessionRef.current = held.providerSessionId;
      recordIdRef.current = held.recordId;
      createdAtRef.current = held.createdAt;
      firstPromptRef.current = held.firstPrompt;
      showAnother();
      setTurns(past ?? []);
    };
    void adopt();
    const off = subscribeCurrentSession(() => void adopt());
    return () => {
      dropped = true;
      off();
    };
  }, [agent, vaultId, tabId, showAnother]);

  // The tab is called what was first asked in it.
  useEffect(() => {
    noteAgentTab(vaultId, tabId, { title: getCurrentSession(tabId)?.firstPrompt || firstAsked(turns) || null, running });
  }, [turns, running, vaultId, tabId]);
  // Closed with the panel, it is not at work any more.
  useEffect(
    () => () => noteAgentTab(vaultId, tabId, { title: getCurrentSession(tabId)?.firstPrompt || null, running: false }),
    [vaultId, tabId]
  );

  // It went on while no panel had it open: what is shown here is short of that.
  useEffect(() => {
    if (!agent) return;
    return agent.sessions.onGrown?.((grown) => {
      invalidateTranscript(vaultId, grown);
      if (grown !== providerSessionRef.current || runningRef.current) return;
      void loadTranscript(vaultId, grown, (v, id) => agent.sessions.transcript(v, id, conversationAgentRef.current ?? undefined)).then((past) => {
        if (past && grown === providerSessionRef.current && !runningRef.current) setTurns(past);
      });
    });
  }, [agent, vaultId]);

  /**
   * Start a run for `message`. Split out from the composer so a QUEUED message
   * can be sent later without going back through the input box.
   */
  const sendMessage = useCallback(async (message: string, first = false, files = NO_FILES) => {
    if ((!message && files.length === 0) || !agent) return;
    setFatal(null);
    setAgain({ text: message, files, first });
    // Attach the highlighted text (if any) as context for the agent, and consume
    // it so its chip clears. The transcript bubble shows just the typed message.
    const sel = activeSelection;
    const asked = sel ? `${selectionContext(sel.quote, docPath)}\n\n${message}` : message;
    const prompt = first ? FIRST_DOCUMENT_BRIEF + asked : asked;
    if (sel) setDismissedQuote(sel.quote);
    // The first message seeds the record's title/preview/created time.
    if (!createdAtRef.current) {
      createdAtRef.current = new Date().toISOString();
      firstPromptRef.current = titleOf({ text: message, files });
    }
    setTurns((prev) => [
      ...prev,
      {
        id: nextTurnId(),
        role: "user",
        blocks: [
          ...files.map((f) => ({ kind: "file" as const, name: f.name, file: f.kind, preview: f.preview })),
          ...(message ? [{ kind: "text" as const, text: message }] : []),
        ],
      },
      { id: nextTurnId(), role: "assistant", blocks: [] },
    ]);
    runningRef.current = true;
    conversationAgentRef.current = chosen;
    setAnswering(chosen);
    firstRunRef.current = first;
    onEditRef.current?.(null);
    setRunning(true);
    const start = () =>
      agent.chat.start(sessionId, {
        prompt,
        message,
        vaultId,
        docId,
        docPath,
        resume: providerSessionRef.current ?? undefined,
        agent: chosen,
        ...(files.length > 0 && { files }),
      });
    let res = await start();
    const giveUp = Date.now() + MOUNT_WAIT_MS;
    while (first && !res.ok && res.error === "vault-not-mounted" && Date.now() < giveUp) {
      await new Promise((again) => setTimeout(again, MOUNT_RETRY_MS));
      // Stopped, or the panel is gone.
      if (!runningRef.current) return;
      res = await start();
    }
    if (!res.ok) {
      runningRef.current = false;
      setRunning(false);
      if (res.error === "claude-not-connected" || res.error === "agent-not-ready") {
        // It was never sent: back into the box, for once they are signed in.
        endFirstRun();
        setTurns((prev) => prev.slice(0, -2));
        giveBack.current({ text: message, files });
        if (res.error === "claude-not-connected") signInLost.current();
        else readinessLost.current();
        return;
      }
      const failed = res.error === "vault-not-mounted" ? "This vault isn't mounted on this machine." : (res.error ?? "Couldn't start the agent.");
      endFirstRun(failed);
      setFatal(failed);
    }
  }, [agent, sessionId, vaultId, docId, docPath, activeSelection, signInLost, readinessLost, onEditRef, endFirstRun, chosen]);

  // What was asked on the first screen, sent from here. A moment later, so that
  // a panel React mounts twice (in development) sends it once, from the one that stays.
  const askWaiting = useFirstDocument((d) => d?.vaultId === vaultId && d.prompt !== null);
  useEffect(() => {
    if (!agent || !askWaiting || !shown) return;
    // The first screen asks Claude, and says so.
    if (chosen !== "claude") return goToAgent(vaultId, "claude", false);
    const soon = setTimeout(() => {
      const prompt = takeFirstAsk(vaultId, tabId);
      if (prompt) void sendMessage(prompt, true);
    }, 0);
    return () => clearTimeout(soon);
  }, [agent, askWaiting, shown, vaultId, tabId, sendMessage, chosen]);

  /**
   * What the message box sends. While a run is in flight the message is QUEUED
   * rather than dropped — waiting for the agent to finish before you are allowed
   * to type the next thing loses the thought you had while reading its answer.
   */
  const submit = (sent: AppendMessage) => {
    const message = sent.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n").trim();
    const files = filesOf(sent.attachments);
    if (!message && files.length === 0) return;
    if (running) setQueue((q) => [...q, { id: nextTurnId(), text: message, files }]);
    else void sendMessage(message, false, files);
  };

  // Start a fresh conversation, forgetting the current thread's resume/record.
  const newChat = useCallback(() => {
    if (running) return;
    clearCurrentSession(tabId);
    // The agent's process holds the old conversation: another one begins without it.
    agent?.chat.close(sessionId);
    conversationAgentRef.current = null;
    providerSessionRef.current = null;
    recordIdRef.current = null;
    createdAtRef.current = null;
    firstPromptRef.current = "";
    showAnother();
    setTurns([]);
    setUsage(null);
    setFatal(null);
    setAgain(null);
  }, [running, agent, sessionId, tabId, showAnother]);

  // Drain one queued message when the run ends. One at a time and in order: each
  // needs the previous run's session id to resume from, which only exists once
  // that run has finished.
  useEffect(() => {
    if (running || nobody || queue.length === 0) return;
    const [next, ...rest] = queue;
    // Both in the async body: taking the message off the queue synchronously
    // while effects flush costs a render pass, and the send that follows is
    // asynchronous anyway.
    void (async () => {
      setQueue(rest);
      await sendMessage(next.text, false, next.files);
    })();
  }, [running, nobody, queue, sendMessage]);

  const stop = useCallback(() => {
    agent?.chat.cancel(sessionId);
    runningRef.current = false;
    endFirstRun();
    setRunning(false);
    // Stopping means stop. Anything typed ahead was queued behind a run the user
    // has just decided against, so sending it now would be the opposite of asked.
    setQueue([]);
  }, [agent, sessionId, endFirstRun]);

  // Refresh the history list: every chat in the vault, whichever document is open.
  // Listing only this document's made the rest look lost once their tabs were gone.
  const refreshSessions = useCallback(() => {
    if (!agent) return;
    void agent.sessions.list(vaultId).then(setSessions).catch(() => setSessions([]));
  }, [agent, vaultId]);

  // Reopen a past session: render its transcript (from ~/.claude) and set up resume.
  const openSession = useCallback(
    async (meta: ChatSessionMeta) => {
      if (running || !agent) return;
      // One conversation is open in one place: two processes would each write their own end of it.
      const open = tabWithSession(vaultId, meta.sessionId);
      if (open && open.id !== tabId) return selectAgentTab(vaultId, open.id);
      setLoadingSession(true);
      setFatal(null);
      const past = await agent.sessions.transcript(vaultId, meta.sessionId, meta.agent).catch(() => null);
      const whose = meta.agent ?? "claude";
      // One saved without a name gets the one it should have had, here and in the list.
      const title = (meta.title === UNTITLED && firstAsked(past ?? [])) || meta.title;
      if (title !== meta.title) {
        void agent.sessions.save(vaultId, { ...meta, title: title.slice(0, 80), preview: title.slice(0, 140) }).catch(() => {});
      }
      conversationAgentRef.current = whose;
      setTabAgent(vaultId, tabId, whose);
      providerSessionRef.current = meta.sessionId;
      recordIdRef.current = meta.id;
      createdAtRef.current = meta.createdAt;
      firstPromptRef.current = title;
      // Picking a conversation from history makes it the one you are having.
      setCurrentSession(tabId, {
        agent: whose,
        recordId: meta.id,
        providerSessionId: meta.sessionId,
        createdAt: meta.createdAt,
        firstPrompt: title,
      });
      setUsage(null);
      showAnother();
      setTurns(past ?? []);
      if (!past) setFatal("This conversation's transcript isn't on this machine — you can't resume it here.");
      setLoadingSession(false);
    },
    [running, agent, vaultId, tabId, showAnother]
  );

  const aboutThis = docId ? sessions.filter((s) => s.docIds.includes(docId)) : [];
  const others = sessions.filter((s) => !aboutThis.includes(s));
  /** The history menu: this document's chats first, then every other one. */
  const pastChats = [
    { label: "Chats about this doc", chats: aboutThis },
    { label: aboutThis.length > 0 ? "Other chats in this vault" : "Chats in this vault", chats: others },
  ].filter((g) => g.chats.length > 0);

  const desktopReady = agent !== null;
  // The first document is written and open: what to do next with it.
  const firstDone = useFirstDocument((d) => d?.vaultId === vaultId && d.tabId === tabId && d.docId !== null && d.answered) && !running && !fatal;
  /** There is no next request to Markbase's own agent. */
  const closed = running ? null : (allowance?.closed ?? null);
  const asks = firstDone ? turns.filter((t) => t.role === "user").length : 0;

  const unqueue = (id: string) => setQueue((q) => q.filter((m) => m.id !== id));
  const composerRef = useRef<ThreadComposerRuntime | null>(null);
  const hosted = !!agent?.hosted;
  const attachments = useMemo(
    () =>
      fileAdapter({
        hosted,
        held: () => composerRef.current?.getState().attachments ?? [],
        refuse: (id, why) => {
          toast.error(why);
          const at = composerRef.current?.getState().attachments.findIndex((a) => a.id === id) ?? -1;
          // Sent already, with this one still being read: the whole message comes back to the box.
          if (at === -1) throw new Error(why);
          void composerRef.current!.getAttachmentByIndex(at).remove();
        },
      }),
    [hosted]
  );
  const runtime = useExternalStoreRuntime<Turn>({
    adapters: { attachments },
    messages: turns,
    convertMessage: messageOf,
    isRunning: running,
    isDisabled: !desktopReady || nobody,
    onNew: async (message) => submit(message),
    onCancel: async () => stop(),
    // A queue lets the box send during a run. Ours is one line of messages, in order.
    queue: {
      items: queue.map((m) => ({ id: m.id, prompt: titleOf(m), parts: [{ type: "text", text: titleOf(m) }] })),
      steerItems: [],
      enqueue: submit,
      steer: submit,
      move: () => {},
      edit: () => {},
      remove: unqueue,
    },
  });
  useEffect(() => {
    const { composer } = runtime.thread;
    composerRef.current = composer;
    giveBack.current = ({ text, files }) => {
      if (!composer.getState().isEmpty) return;
      composer.setText(text);
      for (const { file } of files) void composer.addAttachment(file);
    };
  }, [runtime]);

  const canSend = !running && !nobody && closed === null;
  // Another agent's answer that failed is not the person's message, which went through.
  const wokenLast = turns.filter((t) => t.role === "user").at(-1)?.blocks[0]?.kind === "wake";
  const fixes: FailureFixes = {
    ...(canSend && again && !again.first && !wokenLast && { retry: () => void sendMessage(again.text, false, again.files) }),
    ...(canSend && { resend: (to) => void sendMessage(`Send that task to ${CHAT_AGENT_NAMES[to]} again.`) }),
    signIn: (who) => (who === "claude" ? setSigningIn(true) : void agent?.open(who, vaultId)),
    update: agent?.installed?.update,
    setUp: (who) => openAgentTab(vaultId, who),
  };

  /** What goes at the end of the panel's top line. */
  const beside = (
    <>
      {allowance && !allowance.closed && (
        <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums" title="Free requests to Markbase's Claude">
          {allowance.limit - allowance.used} of {allowance.limit} left
        </span>
      )}
      {usage && (
        <span className="text-[11px] whitespace-nowrap text-muted-foreground tabular-nums" title="How much of what it can keep in mind this conversation has used">
          {usage.percentage}% ctx
        </span>
      )}
      <AgentTasks copies={agent?.copies} onOpenFile={onOpenFile} className={cn(iconBtnCls, "-mr-1.5 [-webkit-app-region:no-drag]")} />
    </>
  );

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <AnsweringAgent.Provider value={talkingTo}>
      <Fixes.Provider value={fixes}>
      <FileDrop disabled={closed !== null} className={cn("flex h-full w-full min-w-0 flex-col bg-background text-sm", !embedded && "border-l")}>
        {bar !== undefined ? (
          bar && shown && createPortal(beside, bar)
        ) : (
          // A drag region on desktop: the window has no title bar of its own, so
          // double-click-to-zoom and drag-to-move only work where the page says they do.
          <header className={cn("flex shrink-0 items-center gap-2 px-4 py-2", isDesktop && "[-webkit-app-region:drag]")}>
            <AgentMark agent={talkingTo} />
            <span className="truncate font-medium">{agentName}</span>
            <div className="ml-auto flex items-center gap-2">{beside}</div>
          </header>
        )}

        <AgentThread key={conversation} onOpenFile={onOpenFile}>
          {loadingSession && (
            <div className="flex justify-center py-6">
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            </div>
          )}
          {turns.length === 0 && !fatal && !loadingSession && !notReady && (
            <p className="mt-8 text-center text-balance text-muted-foreground">
              {signedOut
                ? "Sign in to Claude to chat about your documents here."
                : desktopReady
                  ? "Ask about your documents, or for a change to one."
                  : "Chat with Claude about your documents in the Markbase Mac app."}
            </p>
          )}
          {!desktopReady && (
            <div className="flex justify-center">
              <Button asChild variant="accent">
                <a href={MAC_DOWNLOAD_URL}>Download the Mac app</a>
              </Button>
            </div>
          )}
          {fatal && !closed && <FailureNotice text={fatal} />}
          {asks === 1 && !closed && <FirstChanges onPick={(change) => void sendMessage(change)} />}
          {asks > 1 && !closed && <OtherAgents allowance={allowance} />}
          {agent && notReady && talkingTo !== "claude" && (
            <AgentNotReady agent={talkingTo} readiness={notReady} onOpen={() => void agent.open(talkingTo, vaultId)} update={agent.installed?.update} onUpdated={askReadiness} />
          )}
          {agent && signedOut && (
            <div className="flex flex-col items-center gap-3">
              {turns.length > 0 && <p className="text-center text-muted-foreground">Claude is signed out. Sign in to go on.</p>}
              <Button type="button" variant="accent" onClick={() => setSigningIn(true)}>
                Sign in to Claude
              </Button>
            </div>
          )}
          {agent && <ClaudeSignInDialog port={agent.signIn} openExternal={links.openExternal} open={signingIn} onClose={() => setSigningIn(false)} />}
        </AgentThread>

        <div className="shrink-0 px-3 pb-3">
          {closed ? <HostedClosed closed={closed} /> : (
          <AgentComposer
            placeholder={
              !desktopReady
                ? "Open in the desktop app to chat"
                : signedOut
                  ? "Sign in to Claude to chat"
                  : notReady
                    ? `Set up ${talkingToName} to chat`
                    : running
                      ? `Reply now, and it sends when ${talkingToName} finishes`
                      : `Message ${talkingToName}`
            }
            above={
              <>
                {/* The document's current selection, offered as removable context. */}
                {activeSelection && (
                  <Chip icon={TextSelect} text={selectionLabel(activeSelection.quote)} remove="Remove selected text" onRemove={() => setDismissedQuote(activeSelection.quote)} />
                )}
                {/* Queued while the agent works. Shown because a message that vanished
                    into a queue you can't see is indistinguishable from one that was
                    dropped — and each stays removable until it goes. */}
                {queue.map((m) => (
                  <Chip key={m.id} icon={Clock3} text={titleOf(m)} remove={`Remove queued message ${titleOf(m).slice(0, 40)}`} onRemove={() => unqueue(m.id)} dashed />
                ))}
              </>
            }
            tools={
              <>
                <DropdownMenu onOpenChange={(open) => open && refreshSessions()}>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className={iconBtnCls} aria-label="Chat history" title="Chat history">
                      <History className="size-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" side="top" className="max-h-96 w-72 overflow-y-auto">
                    {sessions.length === 0 && <div className="px-2 py-2 text-xs text-muted-foreground">No saved chats yet.</div>}
                    {pastChats.map(({ label, chats }) => (
                      <DropdownMenuGroup key={label} aria-label={label}>
                        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{label}</DropdownMenuLabel>
                        {chats.map((s) => (
                          <DropdownMenuItem key={s.id} onSelect={() => void openSession(s)} className="flex flex-col items-start gap-0.5" disabled={running}>
                            <span className="w-full truncate font-medium">{s.title}</span>
                            <span className="text-[11px] text-muted-foreground">{agent?.installed && `${CHAT_AGENT_NAMES[s.agent ?? "claude"]} · `}{formatWhen(s.updatedAt)}</span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuGroup>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                <button type="button" onClick={newChat} disabled={running} className={iconBtnCls} aria-label="New chat" title="New chat">
                  <SquarePen className="size-4" />
                </button>
              </>
            }
          />
          )}
        </div>
      </FileDrop>
      </Fixes.Provider>
      </AnsweringAgent.Provider>
    </AssistantRuntimeProvider>
  );
}

/** The mark of who a conversation is with. */
export function AgentMark({ agent }: { agent: ChatAgent }) {
  const Mark = chatAgentIcon(agent);
  return <Mark className={cn("size-4 shrink-0", agent === "claude" && "text-[#d97757]")} />;
}

/** Something that goes with the next message, or waits its turn: one line, and a way to drop it. */
function Chip({ icon: Icon, text, remove, onRemove, dashed = false }: { icon: LucideIcon; text: string; remove: string; onRemove: () => void; dashed?: boolean }) {
  return (
    <div className={cn("flex max-w-full items-center gap-1.5 self-start rounded-lg border bg-muted/40 py-1 pr-1 pl-2 text-xs text-muted-foreground", dashed && "border-dashed")}>
      <Icon className="size-3.5 shrink-0" />
      <span className="max-w-[220px] truncate" title={text}>
        {text}
      </span>
      <button type="button" onClick={onRemove} aria-label={remove} className="grid size-4 shrink-0 place-items-center rounded hover:bg-muted hover:text-foreground">
        <X className="size-3" />
      </button>
    </div>
  );
}
