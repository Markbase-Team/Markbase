import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CHAT_AGENT_NAMES, CHAT_AGENTS } from "@markbase/agent/core/agents";
import { readConversation, sessionsHere, type Conversation, type SessionFile } from "@markbase/agent/sessions/on-this-computer";
import { PRIVATE_FOLDER } from "@markbase/shared/docs";
import { FREE_LIMITS } from "@markbase/shared/limits";
import { sanitizePathSegment } from "@markbase/shared/shared-vault";

// A copy of what the person says with Claude Code, Codex and Grok on this Mac,
// in a vault of its own. Off until they turn it on: what is said stays on the
// computer otherwise. Each conversation is a document, which the vault's folder
// syncs like any other. They are in its Private folder, where no dream reads.

/** What is kept of the choice, for each account on this Mac. */
export interface CopiesSetting {
  on: boolean;
  /** Only conversations that went on after this are copied, in ms. */
  since: number;
  vaultId: string;
}

export interface ConversationCopiesOptions {
  /** The choice of the account that is signed in; null when it never made one, or nobody is. */
  setting: () => CopiesSetting | null;
  /** The vault's folder on this Mac; null when it is not here now. */
  dirOf: (vaultId: string) => string | null;
  /** Where it is written down what was copied. */
  recordPath: string;
  log: (message: string) => void;
  sessions?: () => Promise<SessionFile[]>;
}

const EVERY_MS = 5 * 60_000;
/** A conversation is copied once nobody has said anything in it for this long. */
const QUIET_MS = 60_000;
/** Below the longest a document can be on any plan. */
const PART = Math.floor(FREE_LIMITS.documentCharacters * 0.9);

/** A conversation as documents: one, or more when it is long. */
export function asDocuments(c: Conversation): { path: string; text: string }[] {
  const agent = CHAT_AGENT_NAMES[c.agent];
  const parts: string[] = [""];
  for (const { by, text } of c.said) {
    const message = `**${by === "person" ? "You" : agent}**\n\n${text}\n\n`;
    for (let at = 0; at < message.length; at += PART) {
      const piece = message.slice(at, at + PART);
      if (parts[parts.length - 1].length + piece.length > PART) parts.push("");
      parts[parts.length - 1] += piece;
    }
  }
  // The end of its id tells apart two that began with the same words.
  const name = `${sanitizePathSegment(c.title.slice(0, 60)).replace(/[-\s]+$/, "")} (${c.id.slice(-8)})`;
  return parts.map((text, i) => {
    const part = parts.length > 1 ? `, part ${i + 1}` : "";
    return { path: join(PRIVATE_FOLDER, agent, `${name}${part}.md`), text: `# ${c.title}${part}\n\nSaid with ${agent}${c.cwd ? ` in \`${c.cwd}\`` : ""}.\n\n${text}`.trimEnd() + "\n" };
  });
}

export class ConversationCopies {
  private timer: ReturnType<typeof setInterval> | null = null;
  private looking: Promise<void> | null = null;

  constructor(private readonly options: ConversationCopiesOptions) {}

  start(): void {
    this.timer ??= setInterval(() => void this.look(), EVERY_MS);
    void this.look();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Copy what was said since the last look. */
  look(): Promise<void> {
    return (this.looking ??= this.copy()
      .catch((e: unknown) => this.options.log(`[conversations] not copied: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => (this.looking = null)));
  }

  private async copy(): Promise<void> {
    const { setting, dirOf, sessions = () => sessionsHere(CHAT_AGENTS) } = this.options;
    const began = setting();
    if (!began?.on) return;
    const copied = this.record();
    for (const file of await sessions()) {
      // Asked each time: they may have turned it off, or signed out, since.
      const now = setting();
      if (!now?.on || now.vaultId !== began.vaultId) return;
      const dir = dirOf(now.vaultId);
      if (!dir) return;
      // By what was copied and not by what is there, so that one they deleted stays away until it goes on.
      const key = `${now.vaultId}/${file.id}`;
      if (file.at <= now.since || file.at > Date.now() - QUIET_MS || copied[key] >= file.at) continue;
      const c = await readConversation(file);
      if (c && setting()?.on) {
        for (const { path, text } of asDocuments(c)) {
          const to = join(dir, path);
          mkdirSync(dirname(to), { recursive: true });
          writeFileSync(to, text);
        }
      }
      copied[key] = file.at;
      writeFileSync(this.options.recordPath, JSON.stringify(copied), { mode: 0o600 });
    }
  }

  private record(): { [key: string]: number } {
    try {
      return JSON.parse(readFileSync(this.options.recordPath, "utf8")) as { [key: string]: number };
    } catch {
      return {};
    }
  }
}
