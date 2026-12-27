import { useEffect, useState } from "react";
import { Button } from "@markbase/ui/button";
import type { UpdatesBridge } from "../../preload";

// The card above the vault switcher while an update waits. The notifications
// stop after two (../../updater.ts); this stays until they restart, so it has
// no close button. The documents surface places it in its sidebar (DocsShell's
// `notice`), so it is out of sight while the sidebar is closed.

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
    <div role="status" className="flex flex-col gap-2 rounded-lg border bg-background p-3 text-sm shadow-md">
      <span className="font-medium">Markbase {version} is ready</span>
      <Button variant="accent" size="sm" className="w-full" onClick={onRestart}>
        Restart to update
      </Button>
    </div>
  );
}
