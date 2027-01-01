import type { Caller } from "../src/parts";
import { createRouter, type RouterOptions } from "../src/router";
import { sqliteStorage } from "../src/node/sqlite-storage";

/** A router with two organizations: `home` (claude, codex) and `next-door` (claude). A key is `org:agent`, or `org:` for the person. */
export function network(options: Partial<RouterOptions> = {}) {
  const storage = sqliteStorage(":memory:");
  const route = createRouter({
    signIn: async (req): Promise<Caller | null> => {
      const [, org, agent] = /^Bearer (.+):(.*)$/.exec(req.headers.get("authorization") ?? "") ?? [];
      return org ? { org, agent: agent || null } : null;
    },
    organization: { agents: async (org) => ["claude", ...(org === "home" ? ["codex"] : [])].map((id) => ({ id, name: id === "claude" ? "Claude" : "Codex", description: `${id} here` })) },
    storage,
    base: () => "https://net.test/a",
    waitMs: 20,
    ...options,
  });
  const as =
    (key: string): typeof fetch =>
    (url, init) => {
      const headers = new Headers(init?.headers);
      if (key) headers.set("authorization", `Bearer ${key}`);
      return route(new Request(url as string, { ...init, headers }));
    };
  return { storage, route, as, url: "https://net.test/a" };
}
