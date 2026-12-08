"use client";

// A vault's open flags, asked of GET /docs/flags?vault=, the same call an
// agent's `docs_listFlags` tool makes. The sidebar reads them for the flagged
// list and the marks on the tree; they are asked for again when the vault's
// documents change, and when a flag is removed or a document confirmed in the
// panel (flagsChanged).

import { useEffect, useMemo, useState } from "react";
import { api } from "@markbase/shared/api-client";
import { flaggedDocs, type FlagKind, type FlagView, type FlaggedDoc } from "@markbase/shared/docs";
import { isSharedScope } from "./scope";

const listeners = new Set<() => void>();

/** A flag was removed or a document confirmed: whoever shows the vault's flags asks again. */
export function flagsChanged(): void {
  for (const listener of listeners) listener();
}

export interface VaultFlags {
  /** The flagged documents, the worst first. */
  docs: FlaggedDoc[];
  /** Each flagged document's kinds, for a mark beside its name. */
  byDoc: ReadonlyMap<string, FlagKind[]>;
}

const NO_FLAGS: FlagView[] = [];

/** `reloadKey` asks again when it changes: the shell bumps it when the vault's documents do. */
export function useVaultFlags(vaultId: string | null | undefined, reloadKey = 0): VaultFlags {
  const [flags, setFlags] = useState<FlagView[]>(NO_FLAGS);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    const again = () => setAsked((n) => n + 1);
    listeners.add(again);
    return () => {
      listeners.delete(again);
    };
  }, []);

  useEffect(() => {
    // "Shared with me" and "every vault" are not a vault: nothing to ask about.
    if (!vaultId || isSharedScope(vaultId)) {
      setFlags(NO_FLAGS);
      return;
    }
    let live = true;
    api
      .json<{ flags?: FlagView[] }>(`/api/v1/docs/flags?vault=${encodeURIComponent(vaultId)}`, { cache: "no-store" })
      .then((answer) => live && setFlags(answer.flags ?? NO_FLAGS))
      // Refused or offline: no marks, which is what there was before flags.
      .catch(() => live && setFlags(NO_FLAGS));
    return () => {
      live = false;
    };
  }, [vaultId, reloadKey, asked]);

  return useMemo(() => {
    const docs = flaggedDocs(flags);
    return { docs, byDoc: new Map(docs.map((d) => [d.docId, d.kinds])) };
  }, [flags]);
}
