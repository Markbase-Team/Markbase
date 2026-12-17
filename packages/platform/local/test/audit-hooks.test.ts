import { afterEach, beforeEach, describe, it, expect } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appCliShim } from "../src/app-cli";
import { CLAUDE_HOOKS, CODEX_HOOKS, deadHookBin, hookBinOf, hasSessionContext, hookAgentsOf, resolveCli, shellWord, hookApprovals, installAuditHooks, withCursorHooks, withToolHooks } from "../src/audit-hooks";
import type { AuditHookResult } from "../src/audit-hooks";
import type { McpInstallResult } from "../src/mcp-install";

// The installer merges into files people already keep settings and hooks in,
// from three callers (audit install, mcp install, the desktop app at launch).
// These pin that it adds what is missing, keeps what is there, adds nothing
// the second time, and leaves a file it cannot read or write exactly as it was.

const BIN = "markbase";

describe("withToolHooks", () => {
  it("adds the hooks to empty settings", () => {
    const { settings, added } = withToolHooks({}, CLAUDE_HOOKS, "claude", BIN);
    expect(added).toBe(4);
    expect(settings).toEqual({
      hooks: {
        PreToolUse: [
          {
            matcher: "Edit|Write|MultiEdit",
            hooks: [{ type: "command", command: "markbase write-audit --agent claude" }],
          },
        ],
        PostToolUse: [
          { matcher: "Read", hooks: [{ type: "command", command: "markbase read-audit --agent claude" }] },
          {
            matcher: "Edit|Write|MultiEdit",
            hooks: [{ type: "command", command: "markbase write-audit --agent claude" }],
          },
        ],
        // Every way a session begins gets the vault overview.
        SessionStart: [
          {
            matcher: "startup|resume|clear|compact",
            hooks: [{ type: "command", command: "markbase session-context --agent claude" }],
          },
        ],
        // No Stop hook: the organize offer comes from write-audit, at the write.
      },
    });
  });

  it("gives Codex the same session-start hook, under its own name", () => {
    const { settings } = withToolHooks({}, CODEX_HOOKS, "codex", BIN);
    expect(JSON.stringify(settings)).toContain("markbase session-context --agent codex");
  });

  it("keeps other settings and other hooks, and adds nothing twice", () => {
    const mine = {
      model: "opus",
      hooks: { PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "./lint.sh" }] }] },
    };
    const first = withToolHooks(mine, CLAUDE_HOOKS, "claude", BIN);
    expect(first.settings.model).toBe("opus");
    expect(JSON.stringify(first.settings.hooks)).toContain("./lint.sh");

    const second = withToolHooks(first.settings, CLAUDE_HOOKS, "claude", "npx -y @markbase/cli");
    expect(second.added).toBe(0);
    expect(second.settings).toEqual(first.settings);
  });
});

describe("withCursorHooks", () => {
  it("adds its hooks with the version Cursor wants, once, and no stop hook", () => {
    const first = withCursorHooks({ hooks: { stop: [{ command: "./done.sh" }] } }, BIN);
    expect(first.added).toBe(3);
    expect(first.settings).toEqual({
      version: 1,
      hooks: {
        stop: [{ command: "./done.sh" }],
        beforeReadFile: [{ command: "markbase read-audit --agent cursor" }],
        afterFileEdit: [{ command: "markbase write-audit --agent cursor" }],
        sessionStart: [{ command: "markbase session-context --agent cursor" }],
      },
    });
    expect(withCursorHooks(first.settings, BIN).added).toBe(0);
  });
});

describe("hasSessionContext", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "markbase-bin-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function cli(name: string, script: string): string {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\n${script}\n`);
    chmodSync(path, 0o755);
    return path;
  }

  it("is yes for a CLI that answers --check with the command's name", () => {
    expect(hasSessionContext(cli("new", 'echo "session-context"'))).toBe(true);
  });

  it("is no for an older CLI, which prints its help and exits non-zero", () => {
    expect(hasSessionContext(cli("old", 'echo "Usage: markbase <command>"; exit 1'))).toBe(false);
  });

  it("is no for anything else it says, or a CLI that is not there", () => {
    expect(hasSessionContext(cli("chatty", 'echo "Usage: markbase <command>"'))).toBe(false);
    expect(hasSessionContext(join(dir, "missing"))).toBe(false);
  });
});

describe("resolveCli", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "markbase-path-"));
    writeFileSync(join(dir, "markbase"), "#!/bin/sh\n");
    chmodSync(join(dir, "markbase"), 0o755);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("finds the full path of a CLI named on the PATH it is given", () => {
    expect(resolveCli("markbase", { PATH: dir })).toBe(join(dir, "markbase"));
  });

  it("keeps a path as it is, and has nothing for npx or a name not on the PATH", () => {
    expect(resolveCli("/opt/x/markbase", { PATH: dir })).toBe("/opt/x/markbase");
    expect(resolveCli("npx -y @markbase/cli", { PATH: dir })).toBeNull();
    expect(resolveCli("nothing-here", { PATH: dir })).toBeNull();
  });
});

describe("shellWord", () => {
  it("leaves a plain path alone and quotes one the shell would split", () => {
    expect(shellWord("/opt/homebrew/bin/markbase")).toBe("/opt/homebrew/bin/markbase");
    expect(shellWord("/Users/me/My Tools/markbase")).toBe("'/Users/me/My Tools/markbase'");
    expect(shellWord("/tmp/it's/markbase")).toBe("'/tmp/it'\\''s/markbase'");
  });
});

describe("installAuditHooks", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "markbase-hooks-"));
  });
  afterEach(() => {
    // A read-only file from the test below would otherwise survive the rm.
    for (const dir of [".claude", ".codex", ".cursor"]) {
      try {
        chmodSync(join(home, dir), 0o700);
      } catch {
        // not there
      }
    }
    rmSync(home, { recursive: true, force: true });
  });

  it("without targets, installs only for the agents whose folder is there, and once", () => {
    mkdirSync(join(home, ".claude"));
    mkdirSync(join(home, ".cursor"));

    const first = installAuditHooks({ home, bin: BIN, sessionContext: true });
    expect(first.map((r) => [r.target, r.status, r.added])).toEqual([
      ["claude-code", "installed", 4],
      ["cursor", "installed", 3],
    ]);
    const claude = JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8"));
    expect(Object.keys(claude.hooks).sort()).toEqual(["PostToolUse", "PreToolUse", "SessionStart"]);
    const cursor = JSON.parse(readFileSync(join(home, ".cursor", "hooks.json"), "utf8"));
    expect(cursor.version).toBe(1);

    const second = installAuditHooks({ home, bin: BIN, sessionContext: true });
    expect(second.map((r) => r.status)).toEqual(["unchanged", "unchanged"]);
  });

  it("leaves the session-start hook out for a CLI that does not have the command", () => {
    const results = installAuditHooks({ home, bin: BIN, sessionContext: false, targets: ["claude-code", "codex", "cursor"] });
    expect(results.map((r) => r.added)).toEqual([3, 3, 2]);
    const written = [".claude/settings.json", ".codex/hooks.json", ".cursor/hooks.json"].map((f) => readFileSync(join(home, f), "utf8"));
    for (const text of written) expect(text).not.toContain("session-context");
  });

  it("asks the CLI it will run whether it has the command, when not told", () => {
    const old = join(home, "old-markbase");
    writeFileSync(old, "#!/bin/sh\nexit 1\n");
    chmodSync(old, 0o755);
    const [claude] = installAuditHooks({ home, bin: old, targets: ["claude-code"] });
    expect(claude.added).toBe(3);
    expect(readFileSync(join(home, ".claude", "settings.json"), "utf8")).not.toContain("session-context");
  });

  it("leaves it out when the hooks run the CLI through npx, which would download it at every session start", () => {
    const [claude] = installAuditHooks({ home, bin: "npx -y @markbase/cli", targets: ["claude-code"] });
    expect(claude.added).toBe(3);
    expect(readFileSync(join(home, ".claude", "settings.json"), "utf8")).not.toContain("session-context");
  });

  it("calls the CLI it checked by its full path in every hook", () => {
    const bin = join(home, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "markbase"), '#!/bin/sh\n[ "$2" = "--check" ] && echo session-context\n');
    chmodSync(join(bin, "markbase"), 0o755);
    const env = { PATH: `${bin}:/usr/bin:/bin` };
    installAuditHooks({ home, bin: "markbase", env, targets: ["claude-code", "cursor"] });
    const claude = readFileSync(join(home, ".claude", "settings.json"), "utf8");
    expect(claude).toContain(`${join(bin, "markbase")} session-context --agent claude`);
    expect(claude).toContain(`${join(bin, "markbase")} read-audit --agent claude`);
    // The organize offer comes from write-audit now; no Stop hook is added.
    expect(claude).not.toContain("session-end");
    const cursor = readFileSync(join(home, ".cursor", "hooks.json"), "utf8");
    expect(cursor).toContain(`${join(bin, "markbase")} session-context --agent cursor`);
    expect(cursor).toContain(`${join(bin, "markbase")} write-audit --agent cursor`);
    expect(cursor).not.toContain('"markbase ');
  });

  it("a named agent gets the hooks even when its folder is not there yet", () => {
    const [codex] = installAuditHooks({ home, bin: BIN, sessionContext: true, targets: ["codex"] });
    expect(codex).toMatchObject({ target: "codex", status: "installed", added: 4 });
    const written = JSON.parse(readFileSync(join(home, ".codex", "hooks.json"), "utf8"));
    expect(JSON.stringify(written)).toContain("apply_patch");
  });

  it("merges into existing settings and keeps what is there", () => {
    mkdirSync(join(home, ".claude"));
    const path = join(home, ".claude", "settings.json");
    writeFileSync(path, JSON.stringify({ model: "opus", permissions: { allow: ["Bash(ls)"] } }));

    const [claude] = installAuditHooks({ home, bin: BIN, sessionContext: true, targets: ["claude-code"] });
    expect(claude.status).toBe("installed");
    const written = JSON.parse(readFileSync(path, "utf8"));
    expect(written.model).toBe("opus");
    expect(written.permissions).toEqual({ allow: ["Bash(ls)"] });
    expect(written.hooks.PostToolUse).toHaveLength(2);
  });

  it("leaves a file it cannot parse exactly as it was, and says so", () => {
    mkdirSync(join(home, ".codex"));
    const path = join(home, ".codex", "hooks.json");
    writeFileSync(path, "{ not json");

    const [codex] = installAuditHooks({ home, bin: BIN, sessionContext: true });
    expect(codex.status).toBe("failed");
    expect(codex.detail).not.toBe("");
    expect(readFileSync(path, "utf8")).toBe("{ not json");
  });

  it("skips a read-only file instead of failing on it", () => {
    if (process.getuid?.() === 0) return; // root writes anything
    mkdirSync(join(home, ".cursor"));
    const path = join(home, ".cursor", "hooks.json");
    writeFileSync(path, JSON.stringify({ hooks: {} }));
    chmodSync(path, 0o444);

    const [cursor] = installAuditHooks({ home, bin: BIN, sessionContext: true });
    expect(cursor).toMatchObject({ target: "cursor", status: "skipped" });
    expect(cursor.detail).toContain("read-only");
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ hooks: {} });
  });

  it("returns nothing when no agent is on the machine", () => {
    expect(installAuditHooks({ home, bin: BIN, sessionContext: true })).toEqual([]);
  });
});

describe("hookAgentsOf", () => {
  it("is the agents the MCP server landed on, minus Claude Desktop", () => {
    const results: McpInstallResult[] = [
      { target: "desktop", name: "Claude Desktop", status: "installed", detail: "/x" },
      { target: "claude-code", name: "Claude Code", status: "installed", detail: "claude mcp add" },
      { target: "codex", name: "Codex", status: "skipped", detail: "'codex' is not installed" },
      { target: "cursor", name: "Cursor", status: "installed", detail: "/y" },
    ];
    expect(hookAgentsOf(results)).toEqual(["claude-code", "cursor"]);
    expect(hookAgentsOf([])).toEqual([]);
  });
});

describe("hookApprovals", () => {
  const r = (target: AuditHookResult["target"], status: AuditHookResult["status"]): AuditHookResult => ({
    target,
    name: target,
    path: `/home/me/${target}`,
    status,
    added: status === "installed" ? 2 : 0,
    rewritten: 0,
    detail: "",
  });

  it("asks for Codex's approval whenever its hooks are in place, new or not", () => {
    expect(hookApprovals([r("codex", "installed")])).toEqual([expect.stringContaining("Review hooks")]);
    expect(hookApprovals([r("codex", "unchanged")])).toEqual([expect.stringContaining("Review hooks")]);
  });

  it("asks nothing for hooks that are not there, or for agents that run them as written", () => {
    expect(hookApprovals([r("codex", "skipped"), r("codex", "failed")])).toEqual([]);
    expect(hookApprovals([r("claude-code", "installed"), r("cursor", "unchanged")])).toEqual([]);
  });
});

// The desktop app owns the hooks: at launch it points every markbase hook at
// the CLI it ships. A terminal install takes back only the hooks whose CLI is
// gone, so it never fights a live app.
describe("hookBinOf", () => {
  it("is the CLI a markbase hook calls", () => {
    expect(hookBinOf("markbase write-audit --agent claude")).toBe("markbase");
    expect(hookBinOf("npx -y @markbase/cli read-audit --agent codex")).toBe("npx -y @markbase/cli");
    expect(hookBinOf("/opt/homebrew/bin/markbase session-context --agent cursor")).toBe("/opt/homebrew/bin/markbase");
    expect(hookBinOf("'/Users/me/My Tools/markbase' session-end --agent claude")).toBe("'/Users/me/My Tools/markbase'");
  });

  it("is null for anyone else's hook, even one that runs an audit by that name", () => {
    expect(hookBinOf("./lint.sh")).toBeNull();
    expect(hookBinOf("other-tool write-audit --agent claude")).toBeNull();
    expect(hookBinOf("markbase doctor")).toBeNull();
  });
});

describe("deadHookBin", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "markbase-dead-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("is a path no longer on disk, never a name or npx", () => {
    expect(deadHookBin(join(dir, "gone"))).toBe(true);
    expect(deadHookBin(`'${join(dir, "gone too")}'`)).toBe(true);
    expect(deadHookBin("markbase")).toBe(false);
    expect(deadHookBin("npx -y @markbase/cli")).toBe(false);
  });

  it("is the app's shim once the app it names is deleted, not before", () => {
    const launcher = join(dir, "launcher");
    writeFileSync(launcher, "#!/bin/sh\n");
    const shim = join(dir, "shim");
    writeFileSync(shim, appCliShim(launcher));
    expect(deadHookBin(shim)).toBe(false);
    rmSync(launcher);
    expect(deadHookBin(shim)).toBe(true);
  });

  it("is a live CLI that is not a shim: no", () => {
    const cli = join(dir, "markbase");
    writeFileSync(cli, "#!/bin/sh\n");
    expect(deadHookBin(cli)).toBe(false);
  });
});

describe("taking hooks back", () => {
  const SHIM = "/home/me/.markbaseConfig/bin/markbase";
  const all = (): boolean => true;
  const old = {
    model: "opus",
    hooks: {
      PreToolUse: [{ matcher: "Edit|Write|MultiEdit", hooks: [{ type: "command", command: "markbase write-audit --agent claude" }] }],
      PostToolUse: [
        { matcher: "Bash", hooks: [{ type: "command", command: "./lint.sh" }] },
        { matcher: "Read", hooks: [{ type: "command", command: "npx -y @markbase/cli read-audit --agent claude" }] },
        { matcher: "Edit|Write|MultiEdit", hooks: [{ type: "command", command: "/usr/local/bin/markbase write-audit --agent claude" }] },
      ],
      SessionStart: [{ matcher: "startup|resume|clear|compact", hooks: [{ type: "command", command: "/usr/local/bin/markbase session-context --agent claude" }] }],
      Stop: [{ hooks: [{ type: "command", command: "markbase session-end --agent claude" }] }],
    },
  };

  it("points every markbase hook at the new CLI, keeps the rest, and adds no second copy", () => {
    const { settings, added, rewritten } = withToolHooks(old, CLAUDE_HOOKS, "claude", SHIM, SHIM, all);
    expect(added).toBe(0);
    expect(rewritten).toBe(5);
    const text = JSON.stringify(settings);
    expect(text).toContain("./lint.sh");
    expect(text).not.toMatch(/"markbase |npx|\/usr\/local/);
    expect(text).toContain(`${SHIM} session-end --agent claude`);
    expect(settings.model).toBe("opus");
    // Once pointed, nothing to do.
    expect(withToolHooks(settings, CLAUDE_HOOKS, "claude", SHIM, SHIM, all).rewritten).toBe(0);
  });

  it("rewrites nothing unless told to", () => {
    expect(withToolHooks(old, CLAUDE_HOOKS, "claude", SHIM).rewritten).toBe(0);
  });

  it("leaves a session-start hook alone when there is no CLI to run it with", () => {
    const { settings } = withCursorHooks(
      { hooks: { sessionStart: [{ command: "/gone/markbase session-context --agent cursor" }], afterFileEdit: [{ command: "/gone/markbase write-audit --agent cursor" }] } },
      "npx -y @markbase/cli",
      null,
      all
    );
    expect(settings.hooks).toEqual({
      sessionStart: [{ command: "/gone/markbase session-context --agent cursor" }],
      afterFileEdit: [{ command: "npx -y @markbase/cli write-audit --agent cursor" }],
      beforeReadFile: [{ command: "npx -y @markbase/cli read-audit --agent cursor" }],
    });
  });

  describe("installAuditHooks", () => {
    let home: string;
    beforeEach(() => {
      home = mkdtempSync(join(tmpdir(), "markbase-reclaim-"));
    });
    afterEach(() => rmSync(home, { recursive: true, force: true }));

    const write = (file: string, value: object) => {
      mkdirSync(join(home, file, ".."), { recursive: true });
      writeFileSync(join(home, file), JSON.stringify(value));
    };

    it("with reclaim all (the app), takes over a global CLI's hooks and says how many", () => {
      write(".claude/settings.json", old);
      write(".cursor/hooks.json", { version: 1, hooks: { afterFileEdit: [{ command: "markbase write-audit --agent cursor" }] } });
      const results = installAuditHooks({ home, bin: SHIM, sessionContext: true, reclaim: "all" });
      expect(results.map((r) => [r.target, r.status, r.added, r.rewritten])).toEqual([
        ["claude-code", "installed", 0, 5],
        ["cursor", "installed", 2, 1],
      ]);
      expect(readFileSync(join(home, ".cursor", "hooks.json"), "utf8")).toContain(`${SHIM} write-audit --agent cursor`);
      expect(installAuditHooks({ home, bin: SHIM, sessionContext: true, reclaim: "all" }).map((r) => r.status)).toEqual(["unchanged", "unchanged"]);
    });

    it("by default (a terminal install), takes back only hooks whose CLI is gone", () => {
      const gone = join(home, "Deleted.app", "markbase");
      write(".claude/settings.json", {
        hooks: {
          PreToolUse: [{ matcher: "Edit|Write|MultiEdit", hooks: [{ type: "command", command: `${gone} write-audit --agent claude` }] }],
          PostToolUse: [{ matcher: "Read", hooks: [{ type: "command", command: "/usr/bin/true read-audit --agent claude" }] }],
        },
      });
      const [claude] = installAuditHooks({ home, bin: "markbase", sessionContext: false, targets: ["claude-code"] });
      expect(claude).toMatchObject({ status: "installed", rewritten: 1, added: 1 });
      const text = readFileSync(join(home, ".claude", "settings.json"), "utf8");
      expect(text).toContain("markbase write-audit --agent claude");
      expect(text).not.toContain(gone);
    });
  });
});
