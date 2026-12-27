import { useEffect, useState } from "react";
import { Button } from "@markbase/ui/button";
import type { UpdatesBridge } from "../../preload";

// The strip along the bottom of the main window while an update waits. The
// notifications stop after two (../../updater.ts); this stays until they
// restart, so it has no close button. It takes its own row, and everything
// above gives it up through `--app-notice-h`, so it never covers a document.

/** What `--app-notice-h` is while the strip shows. */
export const UPDATE_BANNER_HEIGHT = "2.5rem";

/** The version a restart would install, or null when none is waiting. */
export function useWaitingUpdate(updates: UpdatesBridge): string | null {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let heard = false;
    const off = updates.onChanged((next) => {
      heard = true;
      setVersion(next);
    });
    // Asked once for an update that was ready before this page loaded. News
    // that arrives first is newer than the answer.
    void updates.waiting().then((now) => {
      if (!heard) setVersion(now);
    });
    return () => {
      heard = true;
      off();
    };
  }, [updates]);
  return version;
}

export function UpdateBanner({ version, onRestart }: { version: string; onRestart: () => void }) {
  return (
    <div
      role="status"
      style={{ height: UPDATE_BANNER_HEIGHT }}
      className="flex shrink-0 items-center justify-center gap-3 border-t bg-muted px-4 text-sm"
    >
      <span className="truncate">Markbase {version} is ready to install.</span>
      <Button variant="accent" size="sm" onClick={onRestart}>
        Restart to update
      </Button>
    </div>
  );
}
