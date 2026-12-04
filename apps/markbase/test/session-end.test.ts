import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOTE_MIN_CHARS, readOffer, readOrganizeState, readLooseNotes } from "@markbase/local/vault";
import { runSessionEnd } from "../src/session-end";
import { runWriteAudit } from "../src/audit";

// `markbase write-audit` notes markdown an agent wrote outside every vault,
// and `markbase session-end`, run by the agent's stop hook, turns a session's
// notes into one offer for the desktop app. Everything lives in a throwaway
// MARKBASE_HOME.

let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "markbase-session-end-")));
  vi.stubEnv("MARKBASE_HOME", join(root, "mbhome"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function note(name: string): string {
  const path = join(root, "repo", name);
  mkdirSync(join(root, "repo"), { recursive: true });
  writeFileSync(path, "# Plan\n\n" + "x".repeat(NOTE_MIN_CHARS));
  return path;
}

const stop = (session: string) => async () => JSON.stringify({ hook_event_name: "Stop", session_id: session, cwd: root });
const at = new Date("2026-12-03T12:00:00Z");

describe("markbase write-audit", () => {
  it("notes a markdown file written outside every vault", async () => {
    const plan = note("PLAN.md");
    await runWriteAudit(["--agent", "claude", "--file", plan]);
    expect(readLooseNotes().map((n) => n.path)).toEqual([plan]);
  });
});

describe("markbase session-end", () => {
  it("leaves one offer for a session that wrote loose notes, and remembers it", async () => {
    const plan = note("PLAN.md");
    await runWriteAudit(["--agent", "claude", "--file", plan]);
    // A note from --file has no session; the stop hook for "no session" offers it.
    const offer = await runSessionEnd(["--agent", "claude"], { payload: async () => JSON.stringify({ hook_event_name: "Stop", cwd: root }), now: () => at });
    expect(offer).toEqual({ agent: "claude", session: null, files: [plan], at: at.toISOString() });
    expect(readOffer()).toEqual(offer);
    expect(readOrganizeState()).toMatchObject({ offeredSessions: ["claude:"], lastOfferAt: at.toISOString() });
    // The same session ending again offers nothing.
    expect(await runSessionEnd(["--agent", "claude"], { payload: async () => JSON.stringify({ hook_event_name: "Stop" }), now: () => at })).toBeNull();
  });

  it("offers nothing for a session that wrote none, or without a payload", async () => {
    expect(await runSessionEnd(["--agent", "codex"], { payload: stop("s1"), now: () => at })).toBeNull();
    expect(await runSessionEnd(["--agent", "codex"], { payload: async () => "not json", now: () => at })).toBeNull();
    expect(readOffer()).toBeNull();
  });

  it("never throws: a failure goes to the audit errors log", async () => {
    const offer = await runSessionEnd(["--agent", "cursor"], {
      payload: async () => {
        throw new Error("stdin broke");
      },
      now: () => at,
    });
    expect(offer).toBeNull();
    const log = join(root, "mbhome", "audit", "errors.log");
    expect(existsSync(log) && readFileSync(log, "utf8")).toContain("session-end: Error: stdin broke");
    // Something thrown that is not an Error is logged too.
    await runSessionEnd(["--agent", "cursor"], {
      payload: () => Promise.reject("plain"),
      now: () => at,
    });
    expect(readFileSync(log, "utf8")).toContain("session-end: Error: plain");
  });

  it("reads nothing from a terminal, where no hook payload comes", async () => {
    const { readStdin } = await import("../src/audit");
    const was = process.stdin.isTTY;
    Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
    try {
      expect(await readStdin()).toBe("");
    } finally {
      Object.defineProperty(process.stdin, "isTTY", { value: was, configurable: true });
    }
  });
});
