"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "./button";
import { copyText } from "./clipboard";
import { cn } from "./utils";

/** How long the tick stays after a copy. */
const COPIED_MS = 1500;

/**
 * Copies `text` to the clipboard and briefly flips to a "Copied" state. The
 * one button for every value shown to be pasted somewhere else: a command, a
 * share link, a webhook's URL and secret. `iconOnly` is the small ghost form
 * that sits beside a value, with `label` as its accessible name. A clipboard
 * that refuses says so (clipboard.ts).
 */
export function CopyButton({
  text,
  label = "Copy",
  iconOnly = false,
  variant = "outline",
  className,
}: {
  text: string;
  label?: string;
  iconOnly?: boolean;
  /** `accent` where copying is the panel's one action. */
  variant?: "outline" | "accent";
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!(await copyText(text))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  }

  const Icon = copied ? Check : Copy;
  if (iconOnly) {
    return (
      <Button type="button" variant="ghost" size="icon-sm" onClick={() => void copy()} aria-label={label} title={label} className={className}>
        <Icon className="size-3.5" />
      </Button>
    );
  }
  return (
    <Button type="button" variant={variant} size={variant === "accent" ? "default" : "sm"} onClick={() => void copy()} className={cn("gap-1.5", className)}>
      <Icon className="size-4" />
      {copied ? "Copied" : label}
    </Button>
  );
}
