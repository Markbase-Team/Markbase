"use client";

import { HOSTED_AGENT_NAME } from "@markbase/shared/docs";
import { useState } from "react";
import { Bot, ChevronDown, Download, Plug, Globe, MoreHorizontal, Share2 } from "lucide-react";
import { docJsonToMarkdown, combineTabMarkdown, docFileSlug, getMarkdown, INDEX_PATH } from "@markbase/shared/docs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@markbase/ui/dropdown-menu";
import { cn } from "@markbase/ui/utils";
import { ComingSoonBadge } from "@markbase/ui/coming-soon";
import { downloadMarkdown } from "./download-doc";
import { useEmbedMode } from "./embed-mode";
import { useConnectedAgents } from "@markbase/ui/agents";
import { AGENTS, useAgentLauncher } from "./agent-launcher";
import { goToAgent } from "./agent-tabs";
import { requestConnect, useInTour } from "./onboarding-flow";
import { PublishDialog, publishLabel, usePublish } from "./publish-button";
import { useDocFetch } from "./doc-client";
import { docCrdtPool } from "./doc-crdt-pool";
import { useDocsPorts } from "./ports";
import type { TabDoc } from "./doc-view";
import { KnowledgeButton } from "./knowledge-button";

/**
 * The active document's actions: a button that moves it into or out of
 * Knowledge, and a "…" menu with Share, Publish to web and Download, plus a
 * read-only/review hint. Lives over the content's top-right on the dashboard, or
 * inline on the guest page. The agent menu lives separately in the top-strip
 * header (see AgentMenu). Must render inside a DocClientProvider so the download
 * carries the right auth. Track changes is switched in the Timeline panel and
 * the bar under the text, not here.
 *
 * Publish status and its dialog live here, above the menu: a menu item unmounts
 * with its menu when chosen, so the dialog could not live inside it.
 */
export function DocActionSet({
  isOwner,
  canShare = isOwner,
  docId,
  tabDocs,
  title,
  editable,
  canComment,
  onOpenShare,
  isDesktop = false,
  publish: publishInitial = { published: false, url: null },
  vaultId = null,
  path = null,
}: {
  isOwner: boolean;
  /** Offer Share. Anyone signed in with the document has it, and what the dialog
   *  lets them do is by their role (ShareDialog). */
  canShare?: boolean;
  docId: string;
  /** Publish state from the workspace payload. Only the owner's menu uses it. */
  publish?: { published: boolean; url: string | null };
  tabDocs: TabDoc[];
  title: string;
  editable: boolean;
  canComment: boolean;
  onOpenShare: () => void;
  /** On desktop the file already lives on disk (the vault syncs it), so the
   *  browser download is redundant and hidden. */
  isDesktop?: boolean;
  /** The document's vault, in which it can be made private. Null: no button. */
  vaultId?: string | null;
  /** Where it is in the vault: its index is neither shared nor published. */
  path?: string | null;
}) {
  // Keyed by document id by the caller (DocView), so a new document starts
  // from its own payload rather than the previous one's toggled state.
  const publish = usePublish(docId, publishInitial);
  const [publishOpen, setPublishOpen] = useState(false);
  const collect = useWholeDocMarkdown(tabDocs);
  const filename = docFileSlug(title);
  const showShare = canShare && path !== INDEX_PATH;
  const showPublish = isOwner && path !== INDEX_PATH;
  const hint = editable ? null : canComment ? "Review" : "Read-only";
  // Not inside an AI app's card (./embed-mode): a framed page cannot be relied
  // on to save a file (Chrome refuses it whatever the card's sandbox allows).
  const embed = useEmbedMode();
  const showDownload = !isDesktop && !embed;

  return (
    <>
      <div className="flex items-center gap-1.5">
        {hint && <span className="mr-1 text-xs text-muted-foreground">{hint}</span>}
        {isOwner && vaultId && <KnowledgeButton docId={docId} vaultId={vaultId} />}
        {(showShare || showPublish || showDownload) && (
          // Not modal: a click elsewhere closes it and also does what it was
          // for. The tour goes from this open menu to the timeline's button.
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Document actions"
                title="Document actions"
                className="inline-flex items-center rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <MoreHorizontal className="size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              {showShare && (
                <DropdownMenuItem onSelect={onOpenShare}>
                  <Share2 className="size-4" />
                  Share
                </DropdownMenuItem>
              )}
              {showPublish && (
                <DropdownMenuItem onSelect={() => setPublishOpen(true)}>
                  <Globe className="size-4" />
                  {publishLabel(publish.status)}
                </DropdownMenuItem>
              )}
              {showDownload && (
                <DropdownMenuItem onSelect={() => void downloadMarkdown(filename, collect)}>
                  <Download className="size-4" />
                  Download
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {showPublish && (
        <PublishDialog open={publishOpen} onOpenChange={setPublishOpen} publish={publish} />
      )}
    </>
  );
}


const agentButton = (active: boolean) =>
  cn("inline-flex items-center gap-0.5 rounded-md p-1.5 transition-colors", active ? "bg-sidebar-accent text-foreground" : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground");

/**
 * The "open this doc in an agent" menu — Claude Code, Codex and Grok open in a
 * tab of the right panel (`onOpenAgentPanel`), "Connect an agent" the connect step;
 * every other agent launches externally in the vault's folder. Rendered in the top-strip header beside the panel tabs. Hidden
 * when there's no launcher or vault (e.g. the guest page).
 *
 * Where nothing in the menu could be used (a browser runs no agent, and none is
 * connected) there is no menu: the button goes straight to connecting one. In
 * the tour it opens the panel, and the tour goes on to the connect step.
 */
export function AgentMenu({
  vaultId,
  docId,
  docPath,
  active = false,
  onOpenAgentPanel,
}: {
  /** The doc's vault — the context an opened agent works in. Absent hides the menu. */
  vaultId: string | null;
  /** Null while no document is open: a blank tab, or one still being written. */
  docId: string | null;
  /** The doc's vault-relative file path, so an opened agent knows which file the
   *  user is viewing ("this document", "the images"). */
  docPath?: string | null;
  /** Highlight the trigger while the Claude Code panel is the open one. */
  active?: boolean;
  /** Open the right panel to the Claude Code tab (the native chat lives there). */
  onOpenAgentPanel?: () => void;
}) {
  const launcher = useAgentLauncher();
  const connected = useConnectedAgents();
  const inTour = useInTour();
  // Inside an AI app's card the person is in their agent already.
  const embed = useEmbedMode();
  if (!launcher || !vaultId) return null;
  const nothingToOpen = !embed && launcher.mode === "cloud" && connected?.length === 0;
  if (inTour || nothingToOpen) {
    return (
      <button
        type="button"
        aria-label="Open in agent"
        title="Connect an agent"
        className={agentButton(active)}
        onClick={() => {
          onOpenAgentPanel?.();
          requestConnect();
        }}
      >
        <Bot className="size-4" />
      </button>
    );
  }
  if (launcher.mode === "hosted") {
    return (
      <button type="button" aria-label="Open in agent" title={`Ask ${HOSTED_AGENT_NAME}`} className={agentButton(active)} onClick={onOpenAgentPanel}>
        <Bot className="size-4" />
      </button>
    );
  }
  const label =
    launcher.mode === "local"
      ? "Open in this vault's folder"
      : "Start a cloud agent on this doc";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Open in agent"
          title={label}
          className={agentButton(active)}
        >
          <Bot className="size-4" />
          <ChevronDown className="size-3 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-64">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {label}
        </DropdownMenuLabel>
        {AGENTS.map((a) => (
          <DropdownMenuItem
            key={a.id}
            disabled={a.comingSoon || !launcher.available(a.id)}
            onSelect={() => {
              if (!a.chat) return launcher.open(a.id, { vaultId, docId: docId ?? undefined, docPath: docPath ?? undefined });
              if (launcher.mode === "local") goToAgent(vaultId, a.chat, active);
              onOpenAgentPanel?.();
            }}
          >
            <a.icon className="size-4" />
            {a.name}
            {a.comingSoon && <ComingSoonBadge className="ml-auto" />}
          </DropdownMenuItem>
        ))}
        {!embed && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={requestConnect}>
              <Plug className="size-4" />
              Connect an agent
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The whole logical document (all tabs) as one Markdown file, for the download.
//
// A tab the editor has open is read from the warm pool: its Y.Doc is the text on
// screen, edits and all, and it is there whether or not there is a network — the
// desktop's file window has no API at all. A tab nothing has opened is fetched,
// and falls back to the loaded snapshot if that fails.
function useWholeDocMarkdown(tabDocs: TabDoc[]): () => Promise<string> {
  const docFetch = useDocFetch();
  const ports = useDocsPorts();

  return async function collect(): Promise<string> {
    const pool = docCrdtPool(ports);
    const parts = await Promise.all(
      tabDocs.map(async (t) => {
        const open = pool.join(t.id);
        if (open) {
          try {
            return getMarkdown((await open).doc);
          } finally {
            pool.release(t.id);
          }
        }
        try {
          const res = await docFetch(`/api/v1/docs/${t.id}`);
          if (res.ok) {
            const data: { doc?: { content?: string } } = await res.json();
            if (typeof data.doc?.content === "string") return data.doc.content;
          }
        } catch {
          // network error — fall back to the version we loaded with
        }
        return docJsonToMarkdown(t.doc_json);
      })
    );
    return combineTabMarkdown(parts);
  };
}
