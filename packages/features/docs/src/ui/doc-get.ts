import type { useDocFetch } from "./doc-client";

const asking = new Map<string, Promise<unknown>>();

/**
 * GET an answer that two places want at the same moment (a document's images:
 * the editor and the sidebar), with one request between them. Only while it is
 * on its way: nothing is kept.
 */
export function docGet<T>(docFetch: ReturnType<typeof useDocFetch>, path: string): Promise<T> {
  const there = asking.get(path);
  if (there) return there as Promise<T>;
  const mine = (async () => {
    const res = await docFetch(path, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
    return (await res.json()) as T;
  })().finally(() => asking.delete(path));
  asking.set(path, mine);
  return mine;
}
