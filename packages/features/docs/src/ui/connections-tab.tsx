"use client";

import { useFlag } from "@markbase/ui/flags";
import { VaultConnections } from "./vault-connections";

// The Connections tab: the tools that tell this vault what happened, shown in
// the workspace like a document, for the vault in focus. A work vault and a
// personal vault each connect their own. Reached from the rail, a vault's gear
// menu, or a document's Properties.

export function ConnectionsTab({ vaultId }: { vaultId?: string | null }) {
  const on = useFlag("connections");
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
      <section className="max-w-2xl">
        <h2 className="text-base font-semibold">Connections</h2>
        {!on ? (
          <p className="mt-1 text-sm text-muted-foreground">Connections aren&apos;t available yet.</p>
        ) : !vaultId ? (
          <p className="mt-1 text-sm text-muted-foreground">Pick a vault. Each vault has its own connections.</p>
        ) : (
          <>
            <p className="mt-1 text-sm text-muted-foreground">
              Events from your tools reach this vault&apos;s documents through their properties.
            </p>
            <div className="mt-6">
              <VaultConnections key={vaultId} vaultId={vaultId} />
            </div>
          </>
        )}
      </section>
    </div>
  );
}
