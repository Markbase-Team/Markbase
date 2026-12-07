import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOTE_MIN_CHARS, readLooseNotes, readOffer, readOrganizeState, writeOrganizeState } from "@markbase/local/vault";
import { runSessionEnd } from "../src/session-end";
import { runWriteAudit } from "../src/audit";

// `markbase write-audit` notes markdown an agent wrote outside every vault and
// leaves the offer for the desktop app right then, folding a run of writes
// into one. `markbase session-end`, the Stop hook CLI 0.9.2 installed, does
// nothing now and stays silent. Everything lives in a throwaway MARKBASE_HOME.

let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "markbase-session-end-")));
  vi.stubEnv("MARKBASE_HOME", join(root, "mbhome"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function note(name: string): string {
  const path = join(root, "repo", name);
  mkdirSync(join(root, "repo"), { recursive: true });
  writeFileSync(path, "# Plan\n\n" + "x".repeat(NOTE_MIN_CHARS));
  return path;
}

describe("markbase write-audit", () => {
  it("notes a markdown file written outside every vault and offers it at once; a second write joins the offer", async () => {
    const plan = note("PLAN.md");
    await runWriteAudit(["--agent", "claude", "--file", plan]);
    expect(readLooseNotes().map((n) => n.path)).toEqual([plan]);
    const first = readOffer();
    expect(first).toMatchObject({ agent: "claude", files: [plan] });
    expect(Date.now() - Date.parse(first!.at)).toBeLessThan(10_000);

    const spec = note("spec.md");
    await runWriteAudit(["--agent", "codex", "--file", spec]);
    expect(readOffer()).toMatchObject({ agent: "codex", files: [plan, spec] });
  });

  it("notes the file but makes no offer while the offers are off", async () => {
    writeOrganizeState({ ...readOrganizeState(), off: true });
    await runWriteAudit(["--agent", "claude", "--file", note("PLAN.md")]);
    expect(readLooseNotes()).toHaveLength(1);
    expect(readOffer()).toBeNull();
  });
});

describe("markbase session-end", () => {
  it("does nothing: no offer, nothing written, nothing printed, for the Stop hooks an earlier CLI installed", async () => {
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await runSessionEnd(["--agent", "claude"])).toBeNull();
    expect(readOffer()).toBeNull();
    expect(existsSync(join(root, "mbhome")) && readdirSync(join(root, "mbhome"))).toBe(false);
    expect(out).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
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
