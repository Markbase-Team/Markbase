// What was said with Claude Code, Codex and Grok on this computer, wherever it
// was said: in a terminal, an editor or the Mac app. Each of them writes every
// conversation to a file of its own, and this reads those files. It changes
// nothing and keeps no copy.
//
//   Claude  ~/.claude/projects/<folder>/<id>.jsonl
//   Codex   ~/.codex/sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl,
//           and .jsonl.zst once it is a week old
//   Grok    ~/.grok/sessions/<folder>/<id>/updates.jsonl
//
// Their formats are theirs to change: a line that is not understood is left out.

import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import * as zlib from "node:zlib";
import type { ChatAgent } from "../core/agents";
import { codexTurns } from "../providers/codex/codexSession";
import { grokTurns } from "../providers/grok/grokSession";
import { list, obj, str, type Json } from "../runtime/jsonRpc";
import { parseTranscript } from "./transcript";
import type { ChatTurn } from "./types";

/** A conversation's file, not read yet. */
export interface SessionFile {
  agent: ChatAgent;
  id: string;
  path: string;
  /** When something was last said, in ms. */
  at: number;
}

export interface SaidLine {
  /** The person, or what was told to the agent by another program; else the agent. */
  by: "person" | "agent";
  text: string;
}

export interface Conversation extends SessionFile {
  /** The folder it is about. */
  cwd: string;
  /** What the person said first, in short. */
  title: string;
  said: SaidLine[];
}

const MAX_FILE = 200 * 1024 * 1024;
const TITLE = 90;
const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;

interface Source {
  /** The folder in the person's home, and the variable that moves it. */
  home: string;
  env: string;
  sessions: string;
  /** How many folders down the files are. */
  depth: number;
  isSession(name: string): boolean;
  id(path: string): string;
  read(path: string): Promise<string>;
  parse(raw: string, path: string): Promise<{ cwd: string; turns: ChatTurn[] } | null>;
}

const text = (path: string) => readFile(path, "utf8");

/** Each line that is JSON. The last one can be half written. */
function jsonLines(raw: string, wanted: (line: string) => boolean): Json[] {
  return raw.split("\n").flatMap((line) => {
    if (!wanted(line)) return [];
    try {
      return [obj(JSON.parse(line))];
    } catch {
      return [];
    }
  });
}

async function unpacked(path: string): Promise<string> {
  if (!path.endsWith(".zst")) return text(path);
  // Node has it since 22.15, and its types here are older; before that, what Codex packed away is out of reach.
  const unpack = (zlib as { zstdDecompressSync?: (packed: Buffer, options: { maxOutputLength: number }) => Buffer }).zstdDecompressSync;
  if (!unpack) return "";
  return unpack(await readFile(path), { maxOutputLength: MAX_FILE }).toString("utf8");
}

/** What Codex says under one name to the apps that run it, and under another in its files. */
function codexItem(item: Json): Json[] {
  const type = str(item.type).toLowerCase();
  if (type === "usermessage") return [{ type: "userMessage", content: item.content }];
  if (type === "agentmessage") return [{ type: "agentMessage", id: item.id, text: list(item.content).map((c) => str(c.text)).join("") }];
  return [];
}

function parseCodex(raw: string): { cwd: string; turns: ChatTurn[] } | null {
  const lines = jsonLines(raw, (l) => /"(?:session_meta|item_completed|user_message|agent_message)"/.test(l));
  const meta = obj(lines.find((l) => l.type === "session_meta")?.payload);
  // An agent it started itself, whose work the conversation that started it tells of.
  const by = obj(meta.source);
  if ("subagent" in by || "internal" in by) return null;
  const events = lines.filter((l) => l.type === "event_msg").map((l) => obj(l.payload));
  const items = events.flatMap((e) => (e.type === "item_completed" ? codexItem(obj(e.item)) : []));
  // Before it wrote items, it wrote only the words.
  const before = events.flatMap((e): Json[] => {
    if (e.type === "user_message") return [{ type: "userMessage", content: [{ text: e.message }] }];
    return e.type === "agent_message" ? [{ type: "agentMessage", id: "", text: str(e.message) }] : [];
  });
  return { cwd: str(meta.cwd), turns: codexTurns(items.some((i) => i.type === "userMessage") ? items : before) };
}

const SOURCES: Record<ChatAgent, Source> = {
  claude: {
    home: ".claude",
    env: "CLAUDE_CONFIG_DIR",
    sessions: "projects",
    depth: 1,
    isSession: (name) => name.endsWith(".jsonl") && UUID.test(name),
    id: (path) => basename(path, ".jsonl"),
    read: text,
    parse: async (raw) => ({ cwd: str(jsonLines(/^.*"cwd":.*$/m.exec(raw)?.[0] ?? "", Boolean)[0]?.cwd), turns: parseTranscript(raw) }),
  },
  codex: {
    home: ".codex",
    env: "CODEX_HOME",
    sessions: "sessions",
    depth: 3,
    isSession: (name) => /^rollout-.*\.jsonl(\.zst)?$/.test(name),
    id: (path) => new RegExp(`(${UUID.source})\\.jsonl`, "i").exec(path)?.[1] ?? "",
    read: unpacked,
    parse: async (raw) => parseCodex(raw),
  },
  grok: {
    home: ".grok",
    env: "GROK_HOME",
    sessions: "sessions",
    depth: 2,
    isSession: (name) => name === "updates.jsonl",
    id: (path) => basename(dirname(path)),
    read: text,
    parse: async (raw, path) => {
      const summary = await text(join(dirname(path), "summary.json")).then((s) => obj(JSON.parse(s)), () => ({}) as Json);
      const updates = jsonLines(raw, (l) => l.includes('_message_chunk"')).filter((l) => l.method === "session/update");
      return { cwd: str(obj(summary.info).cwd), turns: grokTurns(updates.map((l) => obj(obj(l.params).update))) };
    },
  },
};

/** The files `depth` folders down; a folder that cannot be read has none. */
async function filesIn(dir: string, depth: number): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  if (depth === 0) return entries.filter((e) => e.isFile()).map((e) => join(dir, e.name));
  return (await Promise.all(entries.filter((e) => e.isDirectory()).map((e) => filesIn(join(dir, e.name), depth - 1)))).flat();
}

async function sessionsOf(agent: ChatAgent, env: NodeJS.ProcessEnv, home: string): Promise<SessionFile[]> {
  const source = SOURCES[agent];
  const files = (await filesIn(join(env[source.env] || join(home, source.home), source.sessions), source.depth)).filter((p) => source.isSession(basename(p)));
  const found = await Promise.all(
    files.map(async (path): Promise<SessionFile | null> => {
      const file = await stat(path).catch(() => null);
      return file && file.size > 0 && file.size <= MAX_FILE ? { agent, id: source.id(path), path, at: file.mtimeMs } : null;
    })
  );
  return found.filter((f) => f !== null);
}

/** Every conversation on this computer, the one last spoken in first. */
export async function sessionsHere(agents: readonly ChatAgent[], env: NodeJS.ProcessEnv = process.env, home: string = homedir()): Promise<SessionFile[]> {
  return (await Promise.all(agents.map((a) => sessionsOf(a, env, home)))).flat().sort((a, b) => b.at - a.at);
}

/**
 * Read a conversation: what was said, without what the agent thought or did in
 * between. Null when nobody said anything in it, or when it has none of `words`
 * (in small letters), which is found out before the work of taking it apart.
 */
export async function readConversation(file: SessionFile, words: readonly string[] = []): Promise<Conversation | null> {
  const source = SOURCES[file.agent];
  const raw = await source.read(file.path).catch(() => "");
  if (words.length > 0) {
    const all = raw.toLowerCase();
    if (!words.every((w) => all.includes(w))) return null;
  }
  const parsed = await source.parse(raw, file.path);
  if (!parsed) return null;
  const said = parsed.turns.flatMap(({ role, blocks }): SaidLine[] => {
    const text = blocks
      .flatMap((b) => (b.kind === "text" ? [b.text] : b.kind === "wake" ? [`${b.headline}\n${b.text}`] : b.kind === "file" ? [`(file: ${b.name})`] : []))
      .join("\n\n")
      .trim();
    return text ? [{ by: role === "user" ? "person" : "agent", text }] : [];
  });
  const first = said.find((s) => s.by === "person");
  if (!first) return null;
  const title = first.text.replace(/\s+/g, " ");
  return { ...file, cwd: parsed.cwd, title: title.length > TITLE ? `${title.slice(0, TITLE)}…` : title, said };
}
