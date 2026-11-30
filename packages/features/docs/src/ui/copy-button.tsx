"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@markbase/ui/button";

/** How long the tick stays after a copy. */
const TICK_MS = 1500;

/**
 * Put `text` on the clipboard. One button for every place a value is shown to
 * be pasted somewhere else (a share link, a webhook's URL and secret): the
 * icon turns into a tick for a moment, and the toast says what happened.
 */
export function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), TICK_MS);
    return () => clearTimeout(t);
  }, [copied]);

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success("Copied");
    } catch {
      toast.error("Couldn't copy");
    }
  }

  return (
    <Button type="button" size="icon-sm" variant="ghost" onClick={() => void copy()} aria-label={label} className={className}>
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </Button>
  );
}
