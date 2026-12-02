"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { AppHeader } from "@markbase/ui/app-header";
import { cachedGet, peekGet } from "@markbase/ui/app-cache";
import { useNavigation } from "@markbase/ui/navigation";
import type {} from "./routes";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@markbase/ui/select";
import { readLocal, writeLocal } from "./local-store";
import type { VaultMeta } from "./new-vault-modal";
import { VaultConnections } from "./vault-connections";
import { FOCUS_KEY, VAULTS_URL } from "./vault-focus";

// The Connections page: the tools that tell one vault what happened, beside
// Documents in the rail. It shows the vault the person is in, the same one the
// documents surface has focused, because a work vault and a personal vault
// connect different tools. Switching the vault here switches it there too.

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
      <AppHeader title="Connections" />
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
        <section className="max-w-2xl">
          <div className="flex min-h-9 items-center justify-between gap-3">
            <h2 className="min-w-0 truncate text-base font-semibold">{vault ? vault.name : "Connections"}</h2>
            {vaults && vaults.length > 1 && vaultId && (
              <Select value={vaultId} onValueChange={(id) => nav.push(nav.routes.connections(id))}>
                <SelectTrigger className="w-56" aria-label="Vault">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {vaults.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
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
