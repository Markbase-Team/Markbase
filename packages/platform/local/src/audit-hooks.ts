import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { AGENT_NAMES, type AgentId } from "@markbase/shared/agents";
import { appCliShimTarget } from "./app-cli";
import { isJsonObject, type Json, type JsonObject } from "./json";
import type { McpInstallResult } from "./mcp-install";

// The read-audit and write-audit hooks: what tells an agent's direct edit of a
// vault file from the person's own. Each agent runs `markbase read-audit` and
// `markbase write-audit` around its file tools, and the sync daemon matches a
// file change to a recorded write (agent-audit in @markbase/local/vault). Without the
// hooks every such edit is credited to the person.
//
// One installer for the three places that add hooks — `markbase audit install`,
// `markbase mcp install` and the desktop app at launch — so they can never
// write different hooks. Each agent keeps its hooks in a JSON file of its own
// shape:
//   Claude Code  ~/.claude/settings.json   hooks.<Event>[] of { matcher, hooks[] }
//   Codex        ~/.codex/hooks.json       the same shape
//   Cursor       ~/.cursor/hooks.json      { version, hooks.<event>[] of { command } }
//
// The file is merged, never replaced: other settings and other people's hooks
// stay, and running this twice adds nothing the second time. A file that
// cannot be read as JSON, or cannot be written, is left exactly as it was.

/** The agents that take hooks: the MCP targets minus Claude Desktop, which has no file tools. */
const HOOK_AGENT_IDS = ["claude-code", "codex", "cursor"] as const satisfies readonly AgentId[];
export type HookAgent = (typeof HOOK_AGENT_IDS)[number];

export const HOOK_AGENTS: { target: HookAgent; name: string }[] = HOOK_AGENT_IDS.map((target) => ({ target, name: AGENT_NAMES[target] }));

export interface AuditHookResult {
  target: HookAgent;
  /** The agent's name, as people know it. */
  name: string;
  /** The config file the hooks live in. */
  path: string;
  /**
   * installed  hooks were added or pointed at this CLI (`added`, `rewritten`)
   * unchanged  every hook was already there
   * skipped    the agent is not on this machine, or its file is read-only
   * failed     the file could not be read as JSON, or the write failed
   */
  status: "installed" | "unchanged" | "skipped" | "failed";
  added: number;
  /** Hooks already there that now call this install's CLI instead of another one. */
  rewritten: number;
  /** Why it was skipped or failed; empty otherwise. */
  detail: string;
}

export interface AuditHookOptions {
  /**
   * Which agents. Named agents get the hooks whether or not their config
   * folder exists (they were asked for); omitted, every agent whose folder is
   * on this machine.
   */
  targets?: HookAgent[];
  /** How a hook runs the CLI; `auditBin()` when omitted. */
  bin?: string;
  /** The home directory; the real one unless a test says otherwise. */
  home?: string;
  /** The environment the `markbase` probe runs in (a desktop app passes withToolPath()). */
  env?: NodeJS.ProcessEnv;
  /**
   * Whether to add the session-start hook. Omitted, it is added only when the
   * hooks run a CLI on the PATH (not npx, which would download it at every
   * session start) and that CLI has `session-context` (hasSessionContext): an
   * older one answers an unknown command with its help on stdout, and an agent
   * would take that for context at the start of every session. It then calls
   * that CLI by its full path (resolveCli).
   */
  sessionContext?: boolean;
  /**
   * Which markbase hooks already in place to point at this install's CLI.
   * "all": every one that calls another markbase (the desktop app owns the
   * hooks, so they run the CLI that shipped with it). "dead", the default:
   * only those whose CLI is gone (deadHookBin), so a terminal install takes
   * back the hooks of an app that was deleted and leaves a live one alone.
   */
  reclaim?: HookReclaim;
}

export type HookReclaim = "all" | "dead";

/**
 * What a hook runs: the read and write audits around file tools, and the
 * session-start context (`markbase session-context`), which tells a new
 * session which vaults and documents the person has.
 */
type AuditCommand = "read-audit" | "write-audit" | "session-context";

/** The commands a new CLI has and an older one does not: added only after `--check`. */
const SESSION_COMMANDS: AuditCommand[] = ["session-context"];

/** When a session-start hook fires: every way a Claude Code or Codex session begins. */
const SESSION_STARTS = "startup|resume|clear|compact";

/** A hook command one of the installers wrote: `<bin> <command> --agent <agent>`. */
const HOOK_COMMAND = /^(.+) (read-audit|write-audit|session-context|session-end) --agent (\S+)$/;

/** How npx runs the CLI; a hook with this bin fetches the package. */
const NPX_BIN = "npx -y @markbase/cli";

/** A shell word back to the text it stands for (the inverse of shellWord). */
function unquoted(word: string): string {
  return word.length > 1 && word.startsWith("'") && word.endsWith("'") ? word.slice(1, -1).replace(/'\\''/g, "'") : word;
}

/**
 * The CLI a markbase hook calls (as written in the command), or null for a
 * command that is not a markbase hook. Only a bin that is markbase itself
 * counts: `markbase`, a path ending in /markbase, or npx with the package.
 */
export function hookBinOf(command: string): string | null {
  const bin = HOOK_COMMAND.exec(command)?.[1];
  if (bin === undefined) return null;
  return bin === NPX_BIN || /(^|\/)markbase$/.test(unquoted(bin)) ? bin : null;
}

/**
 * Is the CLI a hook calls gone? A path no longer on disk, or the desktop
 * app's shim (app-cli) whose app was deleted. A bare name or npx is never dead.
 */
export function deadHookBin(bin: string): boolean {
  const path = unquoted(bin);
  if (!path.startsWith("/")) return false;
  if (!existsSync(path)) return true;
  const target = appCliShimTarget(path);
  return target !== null && !existsSync(target);
}

/** What a retarget gives back: the value with its commands rewritten, and how many were. */
interface Retargeted<T extends Json> {
  value: T;
  rewritten: number;
}

/** A hook command pointed at `bin` (`sessionBin` for the session-start one), or as it was. */
function retargetedCommand(command: string, bin: string, sessionBin: string | null, reclaim: (bin: string) => boolean): string {
  const parts = HOOK_COMMAND.exec(command);
  const from = hookBinOf(command);
  if (!parts || from === null) return command;
  const to = SESSION_COMMANDS.includes(parts[2] as AuditCommand) ? sessionBin : bin;
  return to !== null && to !== from && reclaim(from) ? `${to} ${parts[2]} --agent ${parts[3]}` : command;
}

/**
 * A config object with every markbase hook command that `reclaim` picks
 * rewritten to call `bin` (`sessionBin` for the session-start one; null
 * leaves those alone). Walks every `command` string, so it fits both the
 * Claude Code/Codex shape and Cursor's.
 */
function retargetedObject(value: JsonObject, bin: string, sessionBin: string | null, reclaim: (bin: string) => boolean): Retargeted<JsonObject> {
  let rewritten = 0;
  const out: JsonObject = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "command" && typeof item === "string") {
      out[key] = retargetedCommand(item, bin, sessionBin, reclaim);
      if (out[key] !== item) rewritten++;
      continue;
    }
    const r = retargeted(item, bin, sessionBin, reclaim);
    out[key] = r.value;
    rewritten += r.rewritten;
  }
  return { value: out, rewritten };
}

/** retargetedObject for any JSON value: arrays item by item, everything else as it is. */
function retargeted(value: Json, bin: string, sessionBin: string | null, reclaim: (bin: string) => boolean): Retargeted<Json> {
  if (isJsonObject(value)) return retargetedObject(value, bin, sessionBin, reclaim);
  if (!Array.isArray(value)) return { value, rewritten: 0 };
  let rewritten = 0;
  const items = value.map((item) => {
    const r = retargeted(item, bin, sessionBin, reclaim);
    rewritten += r.rewritten;
    return r.value;
  });
  return { value: items, rewritten };
}

/** Never rewrite: what a merge does when it is not told to take hooks back. */
const KEEP = (): boolean => false;

/** Does this hook entry already run one of the audit commands? */
function runsAudit(entry: Json, command: AuditCommand): boolean {
  return JSON.stringify(entry).includes(command);
}

/** One hook to add: which event, which tools, which audit command. */
export interface HookSpec {
  event: string;
  matcher: string;
  audit: AuditCommand;
}

export const CLAUDE_HOOKS: HookSpec[] = [
  { event: "PreToolUse", matcher: "Edit|Write|MultiEdit", audit: "write-audit" },
  { event: "PostToolUse", matcher: "Read", audit: "read-audit" },
  { event: "PostToolUse", matcher: "Edit|Write|MultiEdit", audit: "write-audit" },
  { event: "SessionStart", matcher: SESSION_STARTS, audit: "session-context" },
];
// No Stop hook: the offer to organize the notes an agent wrote outside the
// vaults comes from write-audit, at the write. A `markbase session-end` Stop
// hook an earlier CLI installed is left in place; the command does nothing now.

// Codex edits with apply_patch and reads with shell commands.
export const CODEX_HOOKS: HookSpec[] = [
  { event: "PreToolUse", matcher: "apply_patch", audit: "write-audit" },
  { event: "PostToolUse", matcher: "Bash", audit: "read-audit" },
  { event: "PostToolUse", matcher: "apply_patch", audit: "write-audit" },
  { event: "SessionStart", matcher: SESSION_STARTS, audit: "session-context" },
];

/**
 * A Claude Code or Codex settings object with the audit hooks merged in.
 * `added` counts the hooks that were not there already.
 */
export function withToolHooks(
  settings: JsonObject,
  specs: HookSpec[],
  agent: string,
  bin: string,
  /** How the session-start hook calls the CLI: the full path of the one that was checked. */
  sessionBin: string = bin,
  /** Which markbase hooks already there to point at `bin` (see HookReclaim); none by default. */
  reclaim: (bin: string) => boolean = KEEP
): { settings: JsonObject; added: number; rewritten: number } {
  const moved = retargetedObject(isJsonObject(settings.hooks) ? settings.hooks : {}, bin, sessionBin, reclaim);
  const hooks: JsonObject = moved.value;
  let added = 0;
  for (const spec of specs) {
    const existing = hooks[spec.event];
    const entries: Json[] = Array.isArray(existing) ? [...existing] : [];
    const already = entries.some(
      (entry) => isJsonObject(entry) && entry.matcher === spec.matcher && runsAudit(entry, spec.audit)
    );
    if (already) continue;
    entries.push({
      matcher: spec.matcher,
      hooks: [{ type: "command", command: `${SESSION_COMMANDS.includes(spec.audit) ? sessionBin : bin} ${spec.audit} --agent ${agent}` }],
    });
    hooks[spec.event] = entries;
    added++;
  }
  return { settings: { ...settings, hooks }, added, rewritten: moved.rewritten };
}

/** A Cursor hooks.json object with the audit hooks merged in. */
export function withCursorHooks(
  config: JsonObject,
  bin: string,
  /** How the session-start hook calls the CLI; null leaves it out. */
  sessionBin: string | null = bin,
  /** Which markbase hooks already there to point at `bin` (see HookReclaim); none by default. */
  reclaim: (bin: string) => boolean = KEEP
): { settings: JsonObject; added: number; rewritten: number } {
  const moved = retargetedObject(isJsonObject(config.hooks) ? config.hooks : {}, bin, sessionBin, reclaim);
  const hooks: JsonObject = moved.value;
  let added = 0;
  const specs: { event: string; audit: AuditCommand }[] = [
    { event: "beforeReadFile", audit: "read-audit" },
    { event: "afterFileEdit", audit: "write-audit" },
    ...(sessionBin ? [{ event: "sessionStart", audit: "session-context" as const }] : []),
  ];
  for (const spec of specs) {
    const existing = hooks[spec.event];
    const entries: Json[] = Array.isArray(existing) ? [...existing] : [];
    if (entries.some((entry) => runsAudit(entry, spec.audit))) continue;
    entries.push({ command: `${SESSION_COMMANDS.includes(spec.audit) && sessionBin ? sessionBin : bin} ${spec.audit} --agent cursor` });
    hooks[spec.event] = entries;
    added++;
  }
  return { settings: { version: 1, ...config, hooks }, added, rewritten: moved.rewritten };
}

/**
 * Whether the CLI a hook runs (`bin`) has `markbase session-context`. Asked
 * with `--check`, which a CLI that has it answers with its name and nothing
 * else; an older CLI exits non-zero. Anything else (slow, missing) is a no.
 */
export function hasSessionContext(bin: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const run = spawnSync(`${bin} session-context --check`, {
    shell: true,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 30_000,
  });
  return run.status === 0 && run.stdout.trim() === "session-context";
}

/**
 * The full path of the CLI a hook would run by name, found on `env`'s PATH; a
 * path is kept as it is, and npx (which fetches the CLI each time) is null.
 *
 * The session-start hook is written with this path rather than the name: an
 * agent runs hooks with the person's login-shell PATH, which can find a
 * different `markbase` than the one that was checked here. An older one there
 * would print its help into every session.
 */
export function resolveCli(bin: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (bin.startsWith("npx ")) return null;
  if (bin.includes("/")) return bin;
  const found = spawnSync("/bin/sh", ["-c", 'command -v "$0"', bin], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const path = found.status === 0 ? found.stdout.trim() : "";
  return path.startsWith("/") ? path : null;
}

/** A path as one shell word: as it is when it needs no quoting, else in single quotes. */
export function shellWord(path: string): string {
  return /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`;
}

/** A hook list without the session-start hook, for a CLI that does not have the command. */
function withoutSessionContext(specs: HookSpec[]): HookSpec[] {
  return specs.filter((s) => !SESSION_COMMANDS.includes(s.audit));
}

/**
 * How a hook should call the CLI: by name when `markbase` is installed on the
 * PATH (the hook then starts in a fraction of a second), else through npx.
 * `env` is the environment the probe runs in — a desktop app, started without
 * the shell's PATH, passes withToolPath().
 */
export function auditBin(env: NodeJS.ProcessEnv = process.env): string {
  const found = spawnSync("markbase", ["--version"], { stdio: "ignore", env });
  return !found.error && found.status === 0 ? "markbase" : "npx -y @markbase/cli";
}

/** Read a JSON config file; an absent one is empty, an unreadable one is an error. */
function readConfig(path: string): JsonObject {
  if (!existsSync(path)) return {};
  const value: Json = JSON.parse(readFileSync(path, "utf8"));
  if (!isJsonObject(value)) throw new Error(`${path} is not a JSON object`);
  return value;
}

/** Can the file (or, when it is not there yet, its folder) be written? */
function writable(path: string): boolean {
  let probe = path;
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) return false;
    probe = parent;
  }
  try {
    accessSync(probe, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function writeConfig(path: string, settings: JsonObject): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(settings, null, 2)}\n`);
}

interface Target {
  target: HookAgent;
  name: string;
  /** The agent's config folder: the agent is on this machine when it exists. */
  folder: string;
  path: string;
  merge: (settings: JsonObject, bin: string) => { settings: JsonObject; added: number; rewritten: number };
}

/** The agents' hook files; `sessionBin` is how the session-start hook calls the CLI, null for none. */
function targetsIn(home: string, sessionBin: string | null, reclaim: (bin: string) => boolean = KEEP): Target[] {
  const claude = sessionBin ? CLAUDE_HOOKS : withoutSessionContext(CLAUDE_HOOKS);
  const codex = sessionBin ? CODEX_HOOKS : withoutSessionContext(CODEX_HOOKS);
  return [
    {
      target: "claude-code",
      name: "Claude Code",
      folder: join(home, ".claude"),
      path: join(home, ".claude", "settings.json"),
      merge: (settings, bin) => withToolHooks(settings, claude, "claude", bin, sessionBin ?? bin, reclaim),
    },
    {
      target: "codex",
      name: "Codex",
      folder: join(home, ".codex"),
      path: join(home, ".codex", "hooks.json"),
      merge: (settings, bin) => withToolHooks(settings, codex, "codex", bin, sessionBin ?? bin, reclaim),
    },
    {
      target: "cursor",
      name: "Cursor",
      folder: join(home, ".cursor"),
      path: join(home, ".cursor", "hooks.json"),
      merge: (settings, bin) => withCursorHooks(settings, bin, sessionBin, reclaim),
    },
  ];
}

/**
 * How the session-start hook should call the CLI, or null to leave it out. Told
 * yes, the hooks' own `bin`; told no, null. Otherwise the full path of the CLI
 * on the PATH (never npx, which would fetch it at every session start), when
 * that very binary answers `session-context --check`.
 */
function sessionBinFor(bin: string, opts: AuditHookOptions): string | null {
  if (opts.sessionContext !== undefined) return opts.sessionContext ? bin : null;
  const path = resolveCli(bin, opts.env);
  return path && hasSessionContext(shellWord(path), opts.env) ? shellWord(path) : null;
}

/**
 * Add the audit hooks to each agent asked for (or found); one result per
 * agent. Idempotent: a second run reports every agent `unchanged`.
 */
export function installAuditHooks(opts: AuditHookOptions = {}): AuditHookResult[] {
  const home = opts.home ?? homedir();
  const found = targetsIn(home, null);
  const chosenTargets = opts.targets
    ? found.filter((t) => opts.targets!.includes(t.target)).map((t) => t.target)
    : found.filter((t) => existsSync(t.folder)).map((t) => t.target);
  if (chosenTargets.length === 0) return [];
  const bin = opts.bin ?? auditBin(opts.env);
  const sessionBin = sessionBinFor(bin, opts);
  const reclaim = opts.reclaim === "all" ? (): boolean => true : deadHookBin;
  const chosen = targetsIn(home, sessionBin, reclaim).filter((t) => chosenTargets.includes(t.target));
  // A CLI found and checked here is called by its full path in every hook:
  // the agent runs hooks with the login shell's PATH, which can find an older
  // markbase, and an older write-audit does not note loose notes (step 7).
  // Told what to do (opts.sessionContext), the hooks keep the bin they were given.
  const hookBin = opts.sessionContext === undefined && sessionBin ? sessionBin : bin;

  return chosen.map(({ target, name, path, merge }): AuditHookResult => {
    const base = { target, name, path, added: 0, rewritten: 0, detail: "" };
    try {
      const { settings, added, rewritten } = merge(readConfig(path), hookBin);
      if (added + rewritten === 0) return { ...base, status: "unchanged" };
      if (!writable(path)) return { ...base, status: "skipped", detail: `${path} is read-only` };
      writeConfig(path, settings);
      return { ...base, status: "installed", added, rewritten };
    } catch (e) {
      return { ...base, status: "failed", detail: e instanceof Error ? e.message : String(e) };
    }
  });
}

/**
 * What an agent asks of the person before it runs hooks it was given. Codex
 * runs a hook from ~/.codex/hooks.json only once the person has approved it in
 * Codex, and approves the exact command: until then the hooks sit in the file
 * and never fire, so its reads and edits go unrecorded.
 */
const APPROVAL: Partial<Record<HookAgent, string>> = {
  codex:
    "Codex runs new hooks only after you approve them: in the Codex app, click Review hooks by the message box and allow the Markbase ones (in the Codex CLI, type /hooks).",
};

/**
 * The approval each agent still needs, one line per agent whose hooks are in
 * place. `unchanged` counts too: hooks written by an earlier install may never
 * have been approved, and nothing here can tell.
 */
export function hookApprovals(results: AuditHookResult[]): string[] {
  return results
    .filter((r) => r.status === "installed" || r.status === "unchanged")
    .map((r) => APPROVAL[r.target])
    .filter((note): note is string => note !== undefined);
}

/**
 * The agents an MCP install just landed on that can take hooks: `markbase mcp
 * install` adds the hooks to exactly these, so an agent that got the document
 * tools also gets its file edits attributed.
 */
export function hookAgentsOf(results: McpInstallResult[]): HookAgent[] {
  const takesHooks = new Set<string>(HOOK_AGENTS.map((a) => a.target));
  return results
    .filter((r) => r.status === "installed" && takesHooks.has(r.target))
    .map((r) => r.target as HookAgent);
}
