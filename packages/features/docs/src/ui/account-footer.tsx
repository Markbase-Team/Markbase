"use client";

import { useShellChrome } from "@markbase/ui/shell-chrome";
import { cn } from "@markbase/ui/utils";

/**
 * The signed-in person's row, at the foot of the documents sidebar, when the
 * shell has no rail to put it in (see AppFrame). Nothing when it does, and
 * nothing inside an AI app's card, which has no account menu at all.
 */
export function AccountFooter({ className }: { className?: string }) {
  const { account } = useShellChrome();
  if (!account) return null;
  return <div className={cn("shrink-0 border-t p-2", className)}>{account}</div>;
}
