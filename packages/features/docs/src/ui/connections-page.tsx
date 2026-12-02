"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Loader2 } from "lucide-react";
import { AppHeader, headerNoDrag } from "@markbase/ui/app-header";
import { cachedGet, peekGet } from "@markbase/ui/app-cache";
import { useNavigation } from "@markbase/ui/navigation";
import { cn } from "@markbase/ui/utils";
import type {} from "./routes";
import { readLocal, writeLocal } from "./local-store";
import type { VaultMeta } from "./new-vault-modal";
import { VaultConnections } from "./vault-connections";
import { FOCUS_KEY, VAULTS_URL } from "./vault-focus";

// The Connections page: the tools that tell one vault what happened. It is
// reached from the rail, a vault's gear menu, or a document's Properties, and
// shows the vault the person is in, the same one the documents surface has
// focused: a work vault and a personal vault connect different tools.
// Changing vault is done in Documents, and the back link returns there.

type VaultList = { vaults?: VaultMeta[] };

/** The vault to show: the URL's, else the last one focused, else the first. */
export function pickVault(vaults: readonly VaultMeta[], fromUrl: string | null, stored: string | null): string | null {
  for (const id of [fromUrl, stored]) {
    if (id && vaults.some((v) => v.id === id)) return id;
  }
  return vaults[0]?.id ?? null;
}

export function ConnectionsPage() {
  const nav = useNavigation();
  const fromUrl = nav.searchParams.get("vault");
  const [vaults, setVaults] = useState<VaultMeta[] | null>(() => peekGet<VaultList>(VAULTS_URL)?.vaults ?? null);
  // Read after mount: the server has no localStorage, and this page is rendered
  // there too. Undefined until then, and no vault is picked before it is read:
  // the first vault stood in for the remembered one and was saved over it, so
  // the rail's Connections always opened the first vault.
  const [stored, setStored] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    setStored(readLocal(FOCUS_KEY));
    let live = true;
    cachedGet<VaultList>(VAULTS_URL)
      .then((d) => live && setVaults(d.vaults ?? []))
      .catch(() => live && setVaults([]));
    return () => {
      live = false;
    };
  }, []);

  const ready = vaults !== null && stored !== undefined;
  const vaultId = vaults !== null && stored !== undefined ? pickVault(vaults, fromUrl, stored) : null;
  const vault = vaults?.find((v) => v.id === vaultId) ?? null;

  // A vault the URL names is the vault the person is in now. One picked
  // without it is what was remembered (or a stand-in), so nothing is saved.
  useEffect(() => {
    if (fromUrl && vaultId === fromUrl) writeLocal(FOCUS_KEY, fromUrl);
  }, [fromUrl, vaultId]);

  return (
    <main className="flex h-svh w-full min-w-0 flex-col">
      <AppHeader>
        <nav.Link
          href={nav.routes.documents(vaultId ?? undefined)}
          className={cn("flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground", headerNoDrag)}
        >
          <ArrowLeft className="size-4" />
          Documents
        </nav.Link>
      </AppHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
        <section className="max-w-2xl">
          <h2 className="truncate text-base font-semibold">{vault ? `${vault.name} connections` : "Connections"}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Events from your tools reach this vault&apos;s documents through their properties.
          </p>
          <div className="mt-6">
            {!ready ? (
              <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />
            ) : vault ? (
              <VaultConnections key={vault.id} vaultId={vault.id} />
            ) : (
              <p className="text-sm text-muted-foreground">Make a vault first. Its connections show here.</p>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
