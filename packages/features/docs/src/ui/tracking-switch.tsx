"use client";

// The one switch for track changes: in the document's toolbar, in the bar
// under the text and at the top of the Timeline panel. Each place passes its
// own spacing; what it says and does is the same everywhere.

import { ToggleLeft, ToggleRight } from "lucide-react";
import { cn } from "@markbase/ui/utils";

/** What the switch says, wherever it is drawn: the toolbar's menu too. */
export function trackingLabel(on: boolean): string {
  return on ? "Track changes on" : "Track changes off";
}

export function TrackingSwitch({
  on,
  onChange,
  disabled = false,
  className,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!on)}
      disabled={disabled}
      aria-pressed={on}
      title={on ? "Edits are marked until someone accepts them" : "Edits are not marked"}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50",
        className,
      )}
      data-testid="tracking-switch"
    >
      {on ? <ToggleRight className="size-4 shrink-0 text-foreground" /> : <ToggleLeft className="size-4 shrink-0" />}
      {trackingLabel(on)}
    </button>
  );
}
