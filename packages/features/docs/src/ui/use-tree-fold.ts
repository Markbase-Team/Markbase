"use client";

// Whether the sidebar's "All documents" tree is open. It starts as the caller
// says (folded when there are flagged documents above it to look at first),
// and from then on it is as the person left it, per vault: a tree someone
// opened is a tree they want.

import { useCallback, useEffect, useState } from "react";
import { readLocal, writeLocal } from "./local-store";

const KEY = "markbase:docs:tree-open:";

/** What the person last chose for this vault; null: nothing yet. */
function remembered(vaultId: string | null): boolean | null {
  const value = readLocal(KEY + (vaultId ?? "all"));
  return value === null ? null : value === "1";
}

export function useTreeFold(vaultId: string | null, openByDefault: boolean): [boolean, (open: boolean) => void] {
  const [choice, setChoice] = useState<boolean | null>(() => remembered(vaultId));
  // Another vault has its own answer.
  useEffect(() => {
    setChoice(remembered(vaultId));
  }, [vaultId]);
  const set = useCallback(
    (open: boolean) => {
      setChoice(open);
      writeLocal(KEY + (vaultId ?? "all"), open ? "1" : "0");
    },
    [vaultId],
  );
  return [choice ?? openByDefault, set];
}
