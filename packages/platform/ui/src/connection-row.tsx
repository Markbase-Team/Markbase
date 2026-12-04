"use client";

import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { Button } from "./button";

// One thing Markbase connects to — an agent, a webhook's tool — as a row in a
// list: its mark, its name, one muted line under it, and on the right where
// it stands or what to do (Connected, a highlighted Connect, a ⋯ menu). Rows
// sit on hairlines, not in cards, so a list of them reads at a glance.

export function ConnectionRow({
  mark,
  name,
  meta,
  trailing,
  testId,
}: {
  /** The logo, already sized (about 28px). */
  mark: ReactNode;
  name: string;
  /** The line under the name: what it is, and where it stands. */
  meta: ReactNode;
  /** What sits on the right: Connected, ConnectButton, a menu. */
  trailing?: ReactNode;
  testId?: string;
}) {
  return (
    <li className="flex items-center gap-4 border-b py-3.5" data-testid={testId}>
      <span className="grid size-10 shrink-0 place-items-center">{mark}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium">{name}</span>
        <span className="block truncate text-sm text-muted-foreground">{meta}</span>
      </span>
      {trailing}
    </li>
  );
}

/** The highlighted Connect on a row that is not connected yet. */
export function ConnectButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <Button type="button" variant="accent" size="sm" onClick={onClick} aria-label={`Connect ${name}`} className="shrink-0">
      Connect
    </Button>
  );
}

/** Where a connected row stands. */
export function Connected() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
      <Check className="size-4" />
      Connected
    </span>
  );
}
