"use client";

import { useEffect, useState } from "react";
import type { AccountKey, MeKeys } from "@markbase/shared/account-keys";
import { api } from "@markbase/shared/api-client";
import type { KeyCapability } from "@markbase/shared/auth";
import { peekGet, refreshGet, subscribeAppCache } from "@markbase/ui/app-cache";

// The account's API keys (GET /api/v1/me/keys): listed and removed from the
// website and the desktop app, made only on the website, since the server
// makes a key for a signed-in browser and nothing else.

export const KEYS_URL = "/api/v1/me/keys";

/** The keys, newest first; null until the first answer, "failed" if none comes. */
export function useAccountKeys(): AccountKey[] | "failed" | null {
  const [keys, setKeys] = useState<AccountKey[] | "failed" | null>(() => peekGet<MeKeys>(KEYS_URL)?.keys ?? null);
  useEffect(() => {
    let live = true;
    const unsubscribe = subscribeAppCache(() => {
      const cached = peekGet<MeKeys>(KEYS_URL);
      if (cached) setKeys(cached.keys);
    });
    refreshGet<MeKeys>(KEYS_URL)
      .then((d) => live && setKeys(d.keys))
      .catch(() => live && setKeys((had) => had ?? "failed"));
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);
  return keys;
}

/** Ask for the list again after a change. The change is made: a list that does not come back is not its failure. */
const listAgain = () => refreshGet<MeKeys>(KEYS_URL).catch(() => {});

/** Make a key, from a signed-in browser. Answers the key itself, which is never shown again. */
export async function createKey(name: string, access: KeyCapability): Promise<string> {
  const { token } = await api.json<{ token: string }>("/api/admin/api-keys", { method: "POST", body: JSON.stringify({ name, capability: access }) });
  await listAgain();
  return token;
}

/** Remove a key: it stops working. Rejects when the server refuses. */
export async function removeKey(id: string): Promise<void> {
  await api.json(`${KEYS_URL}/${encodeURIComponent(id)}`, { method: "DELETE" });
  await listAgain();
}
