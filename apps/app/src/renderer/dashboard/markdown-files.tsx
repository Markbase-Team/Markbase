import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { OPENER_FALLBACK, OPENER_WAITING } from "@markbase/docs/ui/onboarding-dialog";
import { Button } from "@markbase/ui/button";
import type { DefaultOpenerBridge } from "../../preload";

// Settings › Markdown files: whether a double-clicked .md opens here, and
// making it so. The onboarding asks once; this is where it is after that.

export function MarkdownFiles({ defaultOpener }: { defaultOpener: DefaultOpenerBridge }) {
  // null: not known yet, or this app cannot be the default (a dev build).
  const [isDefault, setIsDefault] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    defaultOpener.current().then(
      (now) => live && setIsDefault(now),
      () => {}
    );
    return () => {
      live = false;
    };
  }, [defaultOpener]);

  if (isDefault === null) return null;

  async function accept() {
    setBusy(true);
    setFailed(false);
    const ok = await defaultOpener.accept().catch(() => false);
    setBusy(false);
    if (ok) setIsDefault(true);
    else setFailed(true);
  }

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">Markdown files</h3>
      <p className="text-sm text-muted-foreground">
        {isDefault ? "Double-click a .md file in Finder and it opens in Markbase." : "Another app opens .md files on this Mac."}
      </p>
      {!isDefault && (
        <Button variant="outline" onClick={() => void accept()} disabled={busy} className="w-full justify-start">
          <FileText className="size-4" />
          {busy ? "Waiting for your Mac…" : "Open .md files with Markbase"}
        </Button>
      )}
      {busy && (
        <p role="status" className="text-xs text-muted-foreground">
          {OPENER_WAITING}
        </p>
      )}
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {OPENER_FALLBACK}
        </p>
      )}
    </section>
  );
}
