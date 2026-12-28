"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, MoonStar } from "lucide-react";
import type { DreamRuns } from "@markbase/shared/docs";
import { refreshGet } from "@markbase/ui/app-cache";
import { Button } from "@markbase/ui/button";
import { creditTag, dollars, endsLine } from "./dream-credit";
import { askDream, DreamDialog, type Dream } from "./dream-dialog";
import type { VaultMeta } from "./new-vault-modal";
import { dreamRunsPath, useHasDream } from "./use-has-dream";

// The way into the dream, at the top of the sidebar's Dream section: what it
// is to someone who has not run one, then one row that says how it is going
// and what is left to spend.

/** Milliseconds between asks while a run is going. Asking also saves what an ended run found. */
const ASK_EVERY_MS = 10_000;

/** How far a run is, in a few words. */
export function runningTag(run: NonNullable<Dream["run"]>): string {
  if (run.waiting) return "In line";
  const p = run.progress;
  return p && p.stage !== "lint" && p.done < p.total ? `${p.done} of ${p.total}` : "Working";
}

export function DreamRow({ vault, onFiles }: { vault: VaultMeta; /** A run ended: the vault's files may have changed. */ onFiles: () => void }) {
  const hasDream = useHasDream(vault.id);
  const [dream, setDream] = useState<Dream | null>(null);
  const [open, setOpen] = useState(false);
  const [asks, setAsks] = useState(0);
  const wasRunning = useRef(false);
  const files = useRef(onFiles);
  files.current = onFiles;

  const going = dream?.run?.status === "running" ? dream.run.id : null;
  useEffect(() => {
    // The window asks by itself while it is open.
    if (!hasDream || open) return;
    let live = true;
    const timer = setTimeout(
      () =>
        askDream(vault.id, going)
          .then((next) => {
            if (!live) return;
            const running = next.run?.status === "running";
            if (wasRunning.current && !running) files.current();
            wasRunning.current = running;
            setDream((known) => ({ ...known, ...next }));
            if (running) setAsks((n) => n + 1);
          })
          .catch(() => live && going && setAsks((n) => n + 1)),
      going ? ASK_EVERY_MS : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [vault.id, hasDream, open, going, asks]);

  const close = useCallback(() => {
    setOpen(false);
    void refreshGet<DreamRuns>(dreamRunsPath(vault.id)).catch(() => {});
  }, [vault.id]);

  if (!hasDream || !dream?.available) return null;
  const { run, credit } = dream;
  const canStart = vault.role !== "member" && dream.starts !== false;
  const invites = !run && canStart && credit?.state !== "used" && credit?.state !== "over";
  const tag = going ? runningTag(run!) : canStart && credit ? creditTag(credit) : null;
  return (
    <>
      {invites ? (
        <div className="mx-2 mb-1 space-y-2.5 rounded-lg border bg-background p-3 text-xs" data-testid="dream-invite">
          <p className="text-muted-foreground">
            <span className="font-medium text-foreground">Let a dream read this vault.</span> It writes pages that connect your documents, and shows where they disagree.
          </p>
          {credit && (
            <p className="text-muted-foreground">
              {dollars(credit.left)} free credit. {endsLine(credit.ends_at)}.
            </p>
          )}
          <Button variant="outline" size="sm" className="w-full" onClick={() => setOpen(true)}>
            <MoonStar />
            See how it works
          </Button>
        </div>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="mx-1 flex w-[calc(100%-0.5rem)] items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-sm hover:bg-muted" data-testid="dream-row">
          {going ? <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden /> : <MoonStar className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
          <span className="min-w-0 flex-1 truncate">{going ? "Dreaming" : canStart && credit?.state !== "used" && credit?.state !== "over" ? "Dream again" : "About dreams"}</span>
          {tag && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{tag}</span>}
        </button>
      )}
      {open && <DreamDialog vault={vault} onClose={close} onFiles={onFiles} />}
    </>
  );
}
