// What an agent is doing in a document before it has changed anything:
// reading it, thinking about a passage, writing one.
//
// Markbase sees an agent only when it calls. So each of these is something
// that was seen or said, never guessed:
//
//   reading    the server is answering its read
//   writing    the server is making its edit, or the agent said it is writing
//   thinking   the agent said so (docs_showWork); nothing else can tell
//
// Between calls an agent that said nothing is only "here", with no word for
// what it does. These travel on the document's live channel beside its edits
// and are stored nowhere. An agent is known by the name its edits carry.

import { isJsonObject, type Json } from "../json";
import { LIVE_FOR_MS } from "./live-writers";

export type AgentDoing = "reading" | "thinking" | "writing";

/** One message on the channel. */
export interface AgentActivity {
  who: string;
  /** "here": it stopped what it was doing (an edit that was refused). "gone": it has finished on this page. */
  doing: AgentDoing | "here" | "gone";
  /** The passage it is at, as it stands in the markdown. */
  quote?: string;
  /** What it has written so far of the text that comes after `quote`, not in the document yet. */
  draft?: string;
}

export const QUOTE_LIMIT = 400;
export const DRAFT_LIMIT = 8_000;

const DOING: ReadonlySet<unknown> = new Set(["reading", "thinking", "writing", "here", "gone"]);

/** The message in a payload off the channel, which any editor of the document can send on; null when it is not one. */
export function agentActivity(payload: Json | undefined): AgentActivity | null {
  if (!isJsonObject(payload)) return null;
  const { who, doing, quote, draft } = payload;
  if (typeof who !== "string" || who === "" || !DOING.has(doing)) return null;
  return {
    who: who.slice(0, 100),
    doing: doing as AgentActivity["doing"],
    ...(typeof quote === "string" && quote && { quote: quote.slice(0, QUOTE_LIMIT) }),
    ...(typeof draft === "string" && draft && { draft: draft.slice(0, DRAFT_LIMIT) }),
  };
}

/** An agent on the page, as of the time asked. */
export interface AgentHere {
  name: string;
  /** Null: it is here, and nobody has said what it is doing. */
  doing: AgentDoing | null;
  quote: string | null;
  draft: string | null;
  lastAt: number;
}

/** How long each word holds with nothing further heard. A read is over at once; an agent that thinks may be a while. */
const HOLDS_MS: Record<AgentDoing, number> = { reading: 4_000, writing: 15_000, thinking: 90_000 };

/**
 * A word that the server is making an edit can reach a reader after the edit
 * itself. One heard this soon after is about the edit already in the text.
 */
const LATE_MS = 1_000;

/** The agents on one page, from what has been heard and what they wrote. Times are the listener's own clock. */
export class AgentsHere {
  private readonly agents = new Map<string, AgentHere>();
  private readonly wroteAt = new Map<string, number>();

  heard(a: AgentActivity, now: number): void {
    if (a.doing === "gone") {
      this.agents.delete(a.who);
      return;
    }
    if (a.doing === "writing" && !a.draft && now - (this.wroteAt.get(a.who) ?? -Infinity) < LATE_MS) return;
    const before = this.agents.get(a.who);
    this.agents.set(a.who, {
      name: a.who,
      doing: a.doing === "here" ? null : a.doing,
      // A new read says nothing about where on the page it is.
      quote: a.quote ?? before?.quote ?? null,
      // The server says only that it is making the edit; the draft stays until the edit is there.
      draft: a.draft ?? (a.doing === "writing" && a.quote === before?.quote ? before?.draft : null) ?? null,
      lastAt: now,
    });
  }

  /** Its edit is in the document: whatever it was writing is written. */
  wrote(name: string, now: number): void {
    this.wroteAt.set(name, now);
    this.agents.set(name, { name, doing: null, quote: null, draft: null, lastAt: now });
  }

  /** Who is here at `now`, by name. */
  at(now: number): AgentHere[] {
    const here: AgentHere[] = [];
    for (const [name, a] of this.agents) {
      const quiet = now - a.lastAt;
      if (quiet > LIVE_FOR_MS) this.agents.delete(name);
      else here.push(a.doing && quiet > HOLDS_MS[a.doing] ? { ...a, doing: null, draft: null } : a);
    }
    return here.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }
}
