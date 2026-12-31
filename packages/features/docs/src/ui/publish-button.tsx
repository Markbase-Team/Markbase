"use client";

import { isLocalDocId } from "./local-file-crdt";
import { api } from "@markbase/shared/api-client";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, ChevronDown, Globe, Loader2 } from "lucide-react";
import { Button } from "@markbase/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@markbase/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@markbase/ui/dropdown-menu";
import { invalidateUrl } from "@markbase/ui/app-cache";
import { copyText } from "@markbase/ui/clipboard";
import { CopyButton } from "@markbase/ui/copy-button";

// Publishing a document to the web, in three parts the header composes: the
// state (`usePublish`), what the menu item that opens the dialog says, and the
// dialog itself. They are separate because the state and the dialog must not
// live inside the menu: an item unmounts with its menu the moment it is chosen.
//
// What is published is a VERSION, not the live text: the public page keeps
// showing the version that was chosen while the document goes on being
// edited. So the item says "Publish to web" whenever there is something to
// publish (nothing public yet, or the document has moved on since the
// published version) and the dialog offers the versions to choose from, with a
// check beside the one that is live.

/** One version in the dialog's list. Mirrors the docs logic's VersionMeta. */
export interface PublishVersion {
  index: number;
  at: number;
  label?: string;
  author?: string;
}

export interface PublishStatus {
  published: boolean;
  url: string | null;
  /** The published version's index. Null when unpublished, or published before versions were pinned. */
  version?: number | null;
  /** The document has changed since the published version. */
  behind?: boolean;
  /** Every version, oldest first. Absent until the status has been fetched. */
  versions?: PublishVersion[];
  /** Documents that are not published, which this page of the dream rests on. */
  unpublished_sources?: { id: string; title: string }[];
}

/** Publish state and the things that change it. Owner-only. */
export interface PublishControl {
  status: PublishStatus;
  busy: boolean;
  /** Publish the text as it stands (no argument), or an existing version. */
  publish: (version?: number) => Promise<void>;
  unpublish: () => Promise<void>;
  /** Ask the server again — the document may have moved on. */
  refresh: () => Promise<void>;
}

/** How often a published document's "is it behind?" is asked again while it is open. */
const REFRESH_MS = 30_000;

/**
 * The caller keys the component that calls this by document id, so switching
 * documents remounts it with the right `initial` (the workspace payload — see
 * LoadedWorkspace.publish). The payload says only whether it is published;
 * which version, and whether the document has moved on, is asked once on
 * mount and again every so often while it is published — the button's colour
 * depends on it, and it changes as the person types.
 */
export function usePublish(docId: string, initial: PublishStatus): PublishControl {
  const [status, setStatus] = useState(initial);
  const [busy, setBusy] = useState(false);
  const url = `/api/v1/docs/${docId}/publish`;

  const refresh = useCallback(async () => {
    invalidateUrl(url);
    const res = await api.request(url).catch(() => null);
    if (!res || !res.ok) return;
    const d: PublishStatus = await res.json().catch(() => ({ published: false, url: null }));
    setStatus(d);
  }, [url]);

  useEffect(() => {
    // One still being written is not on the server to ask about.
    if (!isLocalDocId(docId)) void refresh();
  }, [docId, refresh]);

  useEffect(() => {
    if (!status.published) return;
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [status.published, refresh]);

  async function change(method: "POST" | "DELETE", version?: number): Promise<PublishStatus | null> {
    setBusy(true);
    try {
      const res = await api.request(url, {
        method,
        ...(method === "POST"
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(version === undefined ? {} : { version }),
            }
          : {}),
      });
      invalidateUrl(url); // we just changed it; the cached state is stale
      const d: PublishStatus & { error?: string } = await res
        .json()
        .catch(() => ({ published: false, url: null }));
      if (!res.ok) {
        toast.error(d.error ?? "Failed");
        return null;
      }
      setStatus(d);
      return d;
    } finally {
      setBusy(false);
    }
  }

  async function publish(version?: number) {
    const wasPublished = status.published;
    const d = await change("POST", version);
    if (!d) return;
    if (!wasPublished && d.url) {
      const copied = await copyText(d.url, { failed: null });
      toast.success(copied ? "Published — public link copied" : "Published");
    } else {
      toast.success(version === undefined ? "Published the latest version" : "Published that version");
    }
  }

  async function unpublish() {
    const d = await change("DELETE");
    if (d) toast.success("Unpublished");
  }

  return { status, busy, publish, unpublish, refresh };
}

/** Is there something to publish — nothing public yet, or changes since the published version? */
export function hasUnpublishedChanges(status: PublishStatus): boolean {
  return !status.published || status.behind === true;
}

/** What the menu calls it: "to web", since Knowledge is the other place a document can go. */
export function publishLabel(status: PublishStatus): string {
  return hasUnpublishedChanges(status) ? "Publish to web" : "Published to web";
}

function versionName(v: PublishVersion): string {
  const when = new Date(v.at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `Version ${v.index + 1} · ${when}`;
}

/** What the picker shows: the live version, by number when it is older than the list (archived). */
export function pickerLabel(live: PublishVersion | undefined, pinned: number | null | undefined): string {
  if (live) return versionName(live);
  return typeof pinned === "number" ? `Version ${pinned + 1}` : "Choose a version";
}

/** Choose which version is public: a dropdown, newest first, with a check beside the live one. */
function VersionPicker({ publish }: { publish: PublishControl }) {
  const { status, busy } = publish;
  const versions = [...(status.versions ?? [])].reverse();
  const live = versions.find((v) => v.index === status.version);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={busy} className="h-8 min-w-0 flex-1 justify-between font-normal">
          <span className="truncate">{pickerLabel(live, status.version)}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 w-(--radix-dropdown-menu-trigger-width) overflow-y-auto">
        {status.behind && (
          <DropdownMenuItem onSelect={() => void publish.publish()}>
            <span className="size-4" />
            <span className="flex-1">Latest changes</span>
            <span className="text-xs text-muted-foreground">not published</span>
          </DropdownMenuItem>
        )}
        {versions.map((v) => (
          <DropdownMenuItem
            key={v.index}
            onSelect={() => {
              if (v.index !== status.version) void publish.publish(v.index);
            }}
          >
            {v.index === status.version ? <Check className="size-4" /> : <span className="size-4" />}
            <span className="flex-1 truncate">{versionName(v)}</span>
            {v.label && <span className="text-xs text-muted-foreground">{v.label}</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** How many documents are named. The page itself lists them all, line by line. */
const SOURCES_NAMED = 5;

/** Said before a page of the dream is published: its quotes stay private, but what it says from them does not. */
export function UnpublishedSources({ sources }: { sources: readonly { id: string; title: string }[] }) {
  if (sources.length === 0) return null;
  const more = sources.length - SOURCES_NAMED;
  return (
    <div className="rounded-lg border bg-muted px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
      <p className="text-foreground">
        This page draws on {sources.length === 1 ? "a document that isn’t" : `${sources.length} documents that aren’t`} published.
      </p>
      <p>Readers won’t see names or quotes, but they will read what the page says. Check it first.</p>
      <ul className="mt-1.5 list-disc pl-4">
        {sources.slice(0, SOURCES_NAMED).map((s) => (
          <li key={s.id} className="truncate">
            {s.title || "Untitled"}
          </li>
        ))}
      </ul>
      {more > 0 && <p>and {more} more</p>}
    </div>
  );
}

/** Publish, choose the version that is public, copy the URL, unpublish. */
export function PublishDialog({
  open,
  onOpenChange,
  publish,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  publish: PublishControl;
}) {
  const { status, busy, refresh } = publish;

  // The document may have moved on since the status was last asked.
  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Publish to web</DialogTitle>
          <DialogDescription>Turn this doc into a public page anyone, and any agent, can read.</DialogDescription>
        </DialogHeader>

        <UnpublishedSources sources={status.unpublished_sources ?? []} />

        {status.published && status.url ? (
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex h-8 min-w-0 items-center gap-1 rounded-lg border pr-1 pl-3 text-sm">
              <a
                href={status.url}
                target="_blank"
                rel="noreferrer"
                className="min-w-0 flex-1 truncate text-muted-foreground hover:text-foreground hover:underline"
              >
                {status.url}
              </a>
              <CopyButton text={status.url} label="Copy public link" iconOnly />
            </div>

            <div className="flex min-w-0 items-center gap-2">
              <VersionPicker publish={publish} />
              <Button
                variant="outline"
                onClick={() => void publish.unpublish()}
                disabled={busy}
                className="h-8 shrink-0"
              >
                Unpublish
              </Button>
            </div>

            {status.behind ? (
              <Button onClick={() => void publish.publish()} disabled={busy} className="w-full">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Globe className="size-4" />}
                Publish latest changes
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">
                {status.version === null || status.version === undefined
                  ? "The page follows the document as it is edited. Publish a version to pin it."
                  : "The page is up to date with the document."}
              </p>
            )}
            {(status.version === null || status.version === undefined) && !status.behind && (
              <Button variant="outline" onClick={() => void publish.publish()} disabled={busy} className="w-full">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Globe className="size-4" />}
                Publish this version
              </Button>
            )}
          </div>
        ) : (
          <Button onClick={() => void publish.publish()} disabled={busy} className="w-full">
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Globe className="size-4" />
            )}
            Publish to web
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
