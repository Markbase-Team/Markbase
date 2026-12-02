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
// reached from inside a vault (the row under its file tree, or its gear menu),
// so it shows that vault, the same one the documents surface has focused: a
// work vault and a personal vault connect different tools. Changing vault is
// done in Documents, and the back link returns there.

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
  // Read after mount: the server has no localStorage, and this page is rendered there too.
  const [stored, setStored] = useState<string | null>(null);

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

  const vaultId = vaults ? pickVault(vaults, fromUrl, stored) : null;
  const vault = vaults?.find((v) => v.id === vaultId) ?? null;

  // The vault shown here is the vault the person is in.
  useEffect(() => {
    if (vaultId) writeLocal(FOCUS_KEY, vaultId);
  }, [vaultId]);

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
            {vaults === null ? (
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
