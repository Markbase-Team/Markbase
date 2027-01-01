import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Conversation, SessionFile } from "@markbase/agent/sessions/on-this-computer";
import { FREE_LIMITS } from "@markbase/shared/limits";
import { asDocuments, ConversationCopies, type CopiesSetting } from "../src/conversation-copies";

const ID = "01a2cf89-9a14-75b2-aef7-2e12f95db2f7";
const NOW = Date.now();
const MINUTE = 60_000;

let root: string;
let vault: string;
let setting: CopiesSetting | null;
let at: number;
let copies: ConversationCopies;

const say = (...said: [string, string][]) =>
  writeFileSync(
    join(root, "rollout.jsonl"),
    [{ type: "session_meta", payload: { id: ID, cwd: "/work" } }, ...said.map(([type, text]) => ({ type: "event_msg", payload: { type: "item_completed", item: { type, id: text, content: [{ text }] } } }))].map((l) => JSON.stringify(l)).join("\n")
  );
const kept = () => readdirSync(vault, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".md"));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "markbase-copies-"));
  vault = join(root, "vault");
  mkdirSync(vault);
  setting = { on: true, since: NOW - 60 * MINUTE, vaultId: "v1" };
  at = NOW - 10 * MINUTE;
  say(["UserMessage", "When is the launch?"], ["AgentMessage", "On May 3."]);
  copies = new ConversationCopies({
    setting: () => setting,
    dirOf: (id) => (id === "v1" ? vault : null),
    recordPath: join(root, "record.json"),
    log: (m) => {
      throw new Error(m);
    },
    sessions: async (): Promise<SessionFile[]> => [{ agent: "codex", id: ID, path: join(root, "rollout.jsonl"), at }],
  });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("keeping conversations in a vault", () => {
  it("copies nothing until the person turns it on, nor after they turn it off", async () => {
    for (const choice of [null, { ...setting!, on: false }]) {
      setting = choice;
      await copies.look();
    }
    expect(kept()).toEqual([]);
  });

  it("copies what was said, to the Private folder, and again when it goes on", async () => {
    await copies.look();
    const [file] = kept();
    expect(file).toBe(join("Private", "Codex", "When is the launch (f95db2f7).md"));
    expect(readFileSync(join(vault, file), "utf8")).toBe("# When is the launch?\n\nSaid with Codex in `/work`.\n\n**You**\n\nWhen is the launch?\n\n**Codex**\n\nOn May 3.\n");

    say(["UserMessage", "When is the launch?"], ["AgentMessage", "On May 3."], ["UserMessage", "Who knows?"]);
    at += MINUTE;
    await copies.look();
    expect(kept()).toEqual([file]);
    expect(readFileSync(join(vault, file), "utf8")).toMatch(/\*\*You\*\*\n\nWho knows\?\n$/);
  });

  it("leaves one they deleted away until it goes on", async () => {
    await copies.look();
    rmSync(join(vault, "Private"), { recursive: true });
    await copies.look();
    expect(kept()).toEqual([]);
    at += MINUTE;
    await copies.look();
    expect(kept()).toHaveLength(1);
  });

  it("leaves out what ended before it was turned on, and waits for what is being said now", async () => {
    at = setting!.since - 1;
    await copies.look();
    at = Date.now();
    await copies.look();
    expect(kept()).toEqual([]);
  });

  it("makes a long one several documents, none past the limit, with nothing lost", () => {
    const long = "x".repeat(FREE_LIMITS.documentCharacters * 2);
    const c: Conversation = { agent: "claude", id: ID, path: "", at, cwd: "", title: "Long", said: [{ by: "person", text: "Long" }, { by: "agent", text: long }] };
    const docs = asDocuments(c);
    expect(new Set(docs.map((d) => d.path)).size).toBe(docs.length);
    for (const d of docs) expect(d.text.length).toBeLessThan(FREE_LIMITS.documentCharacters);
    expect(docs.map((d) => d.text).join("").match(/x/g)).toHaveLength(long.length);
  });
});
