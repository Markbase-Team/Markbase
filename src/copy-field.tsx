"use client";

import { CopyButton } from "./copy-button";

/**
 * A value to paste somewhere else — a command, an address, a webhook's secret —
 * in a box with its copy button, under a small label. Wraps rather than cuts
 * a long command short, so what is copied is what is seen.
 */
export function CopyField({ label, value, copyLabel, testId }: { label?: string; value: string; copyLabel: string; testId?: string }) {
  return (
    <div>
      {label && <div className="mb-1 text-xs text-muted-foreground">{label}</div>}
      <div className="flex min-h-10 items-center gap-2 rounded-lg border bg-muted/40 py-1.5 pr-1.5 pl-3">
        <code className="min-w-0 flex-1 font-mono text-xs break-all select-all" data-testid={testId}>
          {value}
        </code>
        <CopyButton text={value} label={copyLabel} iconOnly />
      </div>
    </div>
  );
}
