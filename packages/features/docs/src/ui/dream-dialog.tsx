"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, MoonStar } from "lucide-react";
import { api } from "@markbase/shared/api-client";
import { KNOWLEDGE_FOLDER, type VaultDream } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { RelativeTime } from "@markbase/ui/relative-time";
import { vaultDreamPath } from "./use-has-dream";

// A vault's dream: start one, and see how it is going. A run takes minutes to
// hours and goes on with this window closed; its files are saved the next
// time anyone asks how it went, which this window does while it is open.

/** Milliseconds between asks while a run is going. */
const ASK_EVERY_MS = 3000;

/** What the window says about the dream, in one line. */
export function dreamLine(dream: Extract<VaultDream, { available: true }>): string {
  if (dream.state === "never") return "This vault has not been dreamt yet.";
  if (dream.state === "idle") return dream.error ?? "The dream files are up to date with the last run.";
  const p = dream.progress;
  if (!p || p.stage !== "dream") return "Getting ready";
  return p.done < p.total ? `Read ${p.done} of ${p.total} changed documents` : "Tidying the dream files";
}

export function DreamDialog({ vault, onClose, onFiles }: { vault: { id: string; name: string }; onClose: () => void; /** A run ended: the vault's files may have changed. */ onFiles: () => void }) {
  const url = vaultDreamPath(vault.id);
  const [dream, setDream] = useState<VaultDream | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Why the last start did not happen. Stays until the next one. */
  const [refused, setRefused] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const wasRunning = useRef(false);
  const files = useRef(onFiles);
  files.current = onFiles;

  const show = useCallback((next: VaultDream) => {
    const running = next.available && next.state === "running";
    if (wasRunning.current && !running) files.current();
    wasRunning.current = running;
    setDream(next);
    setError(null);
  }, []);

  // Each answer sets the next ask: only while a run is going, or after a failed ask.
  useEffect(() => {
    if (dream && !error && !(dream.available && dream.state === "running")) return;
    let live = true;
    const ask = () =>
      api
        .json<VaultDream>(url, { cache: "no-store" })
        .then((next) => live && show(next))
        .catch((e: Error) => live && setError(e.message || "Couldn't ask how the dream is going."));
    const timer = setTimeout(() => void ask(), dream || error ? ASK_EVERY_MS : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [url, dream, error, show]);

  async function start() {
    setStarting(true);
    setRefused(null);
    try {
      show(await api.json<VaultDream>(url, { method: "POST" }));
    } catch (e) {
      setRefused(e instanceof Error && e.message ? e.message : "Couldn't start the dream.");
    } finally {
      setStarting(false);
    }
  }

  const running = dream?.available === true && dream.state === "running";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-5" data-testid="dream-dialog">
        <DialogHeader className="border-b-0 pb-0">
          <DialogTitle className="flex items-center gap-2.5 text-lg">
            <MoonStar className="size-5" />
            Dream
          </DialogTitle>
          <DialogDescription>
            Reads the {KNOWLEDGE_FOLDER} folder in {vault.name} and keeps short pages about it in the dream folder, each line with its source. Everything outside {KNOWLEDGE_FOLDER} stays personal, and your documents are not changed.
          </DialogDescription>
        </DialogHeader>
        {dream?.available === false ? (
          <p className="text-sm text-muted-foreground">The dream is not set up here.</p>
        ) : (
          <>
            <div className="text-sm" role="status">
              {!dream && !error && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />}
              {dream && <p>{dreamLine(dream)}</p>}
              {dream?.state === "idle" && dream.finishedAt && (
                <p className="text-muted-foreground">
                  Last run <RelativeTime value={dream.finishedAt} />
                </p>
              )}
              {running && <p className="text-muted-foreground">You can close this window. The dream goes on.</p>}
              {(refused ?? error) && <p className="text-destructive">{refused ?? error}</p>}
            </div>
            <Button variant="accent" size="cta" className="w-full" disabled={!dream || running || starting} onClick={() => void start()}>
              {(running || starting) && <Loader2 className="animate-spin" />}
              {running ? "Dreaming" : "Dream now"}
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
