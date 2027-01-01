import type { AgentTask, TaskState } from "./tasks";

// The three parts that whoever runs the network brings. Everything else is the
// same everywhere. The ones in ./node run it for one person, with a file of
// agents and a one-file database; Markbase brings its keys, accounts and tables.

/** Who is calling. */
export interface Caller {
  org: string;
  /** The agent, or null for a person, or the program that runs a person's agents. */
  agent: string | null;
}

/** Sign-in: who sent this request, or null when nobody the network knows did. */
export type SignIn = (req: Request) => Promise<Caller | null>;

export interface AgentEntry {
  /** In its address: lower-case letters, digits and dashes. */
  id: string;
  name: string;
  description: string;
}

/** Organization: which agents belong together. */
export interface Organization {
  agents(org: string): Promise<AgentEntry[]>;
}

export interface TaskQuery {
  org: string;
  to?: string;
  from?: string;
  /** Sent by this agent or to it. */
  with?: string;
  states?: readonly TaskState[];
  /** Its conversation is this connector's, and has not been told. */
  untoldTo?: string;
  contextId?: string;
  limit: number;
  /** "first": the oldest first, for an inbox. "last": the latest change first, for a list. */
  order: "first" | "last";
}

/** Storage: where the tasks are. */
export interface Storage {
  get(org: string, id: string): Promise<AgentTask | null>;
  list(query: TaskQuery): Promise<AgentTask[]>;
  /**
   * Keep a task: a new one when `was` is null, or in place of version `was`.
   * False when it is not that version any more. This is the one thing that
   * must happen at once: two connectors that take the same task both call it,
   * and one gets false.
   */
  save(task: AgentTask, was: number | null): Promise<boolean>;
}
