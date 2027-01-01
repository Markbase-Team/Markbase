import type { Storage, TaskQuery } from "../parts";
import type { AgentTask } from "../tasks";

// Storage in one file, for a router of your own. Needs Node 22.13 or later,
// which comes with SQLite.

/** As much of Node's own as is used here. */
interface Database {
  exec(sql: string): void;
  prepare(sql: string): { get(...args: unknown[]): unknown; all(...args: unknown[]): unknown[]; run(...args: unknown[]): { changes: number | bigint } };
  close(): void;
}

/** Asked of Node at run time, so that a program which never calls this runs on an older one. */
function sqlite(): { DatabaseSync: new (file: string) => Database } {
  const found = process.getBuiltinModule?.("node:sqlite") as { DatabaseSync: new (file: string) => Database } | undefined;
  if (!found) throw new Error("Keeping tasks in a file needs Node 22.13 or later.");
  return found;
}

const SCHEMA = `
create table if not exists tasks (
  org text not null, id text not null, version integer not null, state text not null,
  sender text, receiver text not null, context_id text not null, connector text, told integer not null,
  created_at text not null, updated_at text not null, task text not null,
  primary key (org, id)
);
create index if not exists tasks_receiver on tasks (org, receiver, state, created_at);
create index if not exists tasks_untold on tasks (org, connector) where told = 0;
create index if not exists tasks_updated on tasks (org, updated_at);
`;

export function sqliteStorage(file: string): Storage & { close(): void } {
  const db = new (sqlite().DatabaseSync)(file);
  db.exec("pragma journal_mode = wal; pragma busy_timeout = 5000;");
  db.exec(SCHEMA);
  const read = (row: unknown): AgentTask => JSON.parse((row as { task: string }).task) as AgentTask;
  const values = (t: AgentTask) => [t.version, t.status.state, t.from, t.to, t.contextId, t.returnTo?.connector ?? null, t.told ? 1 : 0, t.createdAt, t.updatedAt, JSON.stringify(t)];

  return {
    async get(org, id) {
      const row = db.prepare("select task from tasks where org = ? and id = ?").get(org, id);
      return row ? read(row) : null;
    },
    async list({ org, to, from, with: either, states, untoldTo, contextId, limit, order }: TaskQuery) {
      const where = ["org = ?"];
      const args: (string | number)[] = [org];
      const and = (sql: string, ...more: string[]) => {
        where.push(sql);
        args.push(...more);
      };
      if (to) and("receiver = ?", to);
      if (from) and("sender = ?", from);
      if (either) and("(sender = ? or receiver = ?)", either, either);
      if (states) and(`state in (${states.map(() => "?").join(", ")})`, ...states);
      if (untoldTo) and("connector = ? and told = 0", untoldTo);
      if (contextId) and("context_id = ?", contextId);
      const by = order === "first" ? "created_at, id" : "updated_at desc, id";
      return db.prepare(`select task from tasks where ${where.join(" and ")} order by ${by} limit ?`).all(...args, limit).map(read);
    },
    async save(task, was) {
      if (was === null) {
        const made = db
          .prepare("insert into tasks (version, state, sender, receiver, context_id, connector, told, created_at, updated_at, task, org, id) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict do nothing")
          .run(...values(task), task.org, task.id);
        return Number(made.changes) === 1;
      }
      const kept = db
        .prepare("update tasks set version = ?, state = ?, sender = ?, receiver = ?, context_id = ?, connector = ?, told = ?, created_at = ?, updated_at = ?, task = ? where org = ? and id = ? and version = ?")
        .run(...values(task), task.org, task.id, was);
      return Number(kept.changes) === 1;
    },
    close: () => db.close(),
  };
}
