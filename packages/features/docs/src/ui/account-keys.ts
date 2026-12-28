"use client";

import { useEffect, useState } from "react";
import type { AccountKey, MeKeys, MeUsage } from "@markbase/shared/account-keys";
import { api } from "@markbase/shared/api-client";
import type { KeyCapability } from "@markbase/shared/auth";
import { peekGet, refreshGet, subscribeAppCache } from "@markbase/ui/app-cache";

// The account's API keys (GET /api/v1/me/keys): listed and removed from the
// website and the desktop app, made only on the website, since the server
// makes a key for a signed-in browser and nothing else.

export const KEYS_URL = "/api/v1/me/keys";

/** An answer about the account, kept up to date with the cache; null until the first one, "failed" if none comes. */
function useAccountAnswer<T extends object>(url: string): T | "failed" | null {
  const [answer, setAnswer] = useState<T | "failed" | null>(() => peekGet<T>(url) ?? null);
  useEffect(() => {
    let live = true;
    const unsubscribe = subscribeAppCache(() => {
      const cached = peekGet<T>(url);
      if (cached) setAnswer(cached);
    });
    refreshGet<T>(url)
      .then((d) => live && setAnswer(d))
      .catch(() => live && setAnswer((had) => had ?? "failed"));
    return () => {
      live = false;
      unsubscribe();
    };
  }, [url]);
  return answer;
}

/** The keys, newest first. */
export function useAccountKeys(): AccountKey[] | "failed" | null {
  const answer = useAccountAnswer<MeKeys>(KEYS_URL);
  return answer === null || answer === "failed" ? answer : answer.keys;
}

/** How many API requests they made, by day and by key. */
export const useApiUsage = () => useAccountAnswer<MeUsage>("/api/v1/me/usage");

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
