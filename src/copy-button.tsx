"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "./button";
import { cn } from "./utils";

/** How long the tick stays after a copy. */
const COPIED_MS = 1500;

/**
 * Copies `text` to the clipboard and briefly flips to a "Copied" state. The
 * one button for every value shown to be pasted somewhere else: a command, a
 * share link, a webhook's URL and secret. `iconOnly` is the small ghost form
 * that sits beside a value, with `label` as its accessible name. A clipboard
 * that refuses says so.
 */
export function CopyButton({
  text,
  label = "Copy",
  iconOnly = false,
  className,
}: {
  text: string;
  label?: string;
  iconOnly?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  function copy() {
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), COPIED_MS);
      },
      () => toast.error("Couldn't copy")
    );
  }

  const Icon = copied ? Check : Copy;
  if (iconOnly) {
    return (
      <Button type="button" variant="ghost" size="icon-sm" onClick={copy} aria-label={label} title={label} className={className}>
        <Icon className="size-3.5" />
      </Button>
    );
  }
  return (
    <Button type="button" variant="outline" size="sm" onClick={copy} className={cn("gap-1.5", className)}>
      <Icon className="size-4" />
      {copied ? "Copied" : label}
    </Button>
  );
}
