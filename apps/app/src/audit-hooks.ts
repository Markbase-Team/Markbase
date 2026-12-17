import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  appCliShimPath,
  auditBin,
  ensureAppCliShim,
  hookApprovals,
  installAuditHooks,
  shellWord,
  withToolPath,
  type AppCliShimResult,
  type AuditHookOptions,
  type AuditHookResult,
} from "@markbase/local";

// The audit hooks at launch. An agent that edits a mounted vault's files
// directly (Claude Code, Codex, Cursor) looks, to the sync, exactly like the
// person typing; its read-audit and write-audit hooks are the only thing that
// tells the two apart. The CLI adds them with `markbase mcp install`; a machine
// that only has the app would otherwise never get them. So the app runs the
// same installer (@markbase/local) for the agents it finds on this machine.
//
// Idempotent and quiet: a launch that changes nothing logs nothing. A config
// file that is read-only or cannot be parsed is left exactly as it was, and
// that is logged. MARKBASE_AUDIT_HOOKS=off turns the whole step off, the way
// MARKBASE_TICKETS gates the ticket worker.
//
// A packaged app carries its own CLI (Contents/Resources/cli, built from the
// same commit). Its hooks call that CLI, through the shim at a fixed path that
// follows the app wherever it is moved (@markbase/local app-cli), and the app
// owns them: hooks that call another markbase (a global npm install, an older
// app) are rewritten to it at launch. The person's terminal `markbase`, PATH
// and global install are not touched. A dev run has no bundled CLI and keeps
// the old way: `markbase` on the PATH, else npx.

export const AUDIT_HOOKS_ENV = "MARKBASE_AUDIT_HOOKS";

/**
 * The launcher of the CLI inside a packaged app, or null when this app has
 * none (a dev run, or a build from before it shipped one).
 */
export function bundledCliPath(resourcesPath: string, packaged: boolean, exists: (path: string) => boolean = existsSync): string | null {
  if (!packaged) return null;
  const launcher = join(resourcesPath, "cli", "markbase");
  return exists(launcher) ? launcher : null;
}

/** Off when asked for by name; on otherwise. */
export function auditHooksOff(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[AUDIT_HOOKS_ENV] === "off";
}

export interface EnsureAuditHooksDeps {
  /** One line to the vault log. */
  log: (message: string) => void;
  /**
   * Whether this machine has a key. Hooks on a signed-out machine would run
   * `markbase` on every tool call for vaults that cannot exist yet.
   */
  signedIn: boolean;
  env?: NodeJS.ProcessEnv;
  /** The installer; the real one unless a test says otherwise. */
  install?: (opts: AuditHookOptions) => AuditHookResult[];
  /** The launcher of the CLI this app ships (bundledCliPath); null for none. */
  bundledCli?: string | null;
  /** Points the shim at the bundled CLI; the real one unless a test says otherwise. */
  shim?: (launcher: string) => AppCliShimResult;
  /** How hooks call a CLI on the PATH, for an app with none of its own; onPath unless a test says otherwise. */
  pathBin?: (env: NodeJS.ProcessEnv) => string;
}

/** `markbase` when it is on the PATH (with the usual install locations added), else npx. */
function onPath(env: NodeJS.ProcessEnv): string {
  return auditBin(withToolPath(env));
}

/**
 * How the hooks call the CLI. With a bundled CLI: the shim, pointed at it
 * first, and every markbase hook taken over (reclaim "all"); it has
 * session-context, so there is nothing to probe. Without one: `markbase` on
 * the PATH, else npx. The app was not started from a shell, so `markbase` is
 * looked up on a PATH that has the usual install locations; the hook command
 * itself runs in the agent's own shell, which has the person's PATH.
 */
function hookOptions(deps: EnsureAuditHooksDeps, env: NodeJS.ProcessEnv): AuditHookOptions {
  if (deps.bundledCli) {
    const shim = (deps.shim ?? ((launcher: string) => ensureAppCliShim(launcher, appCliShimPath())))(deps.bundledCli);
    if (shim.changed) deps.log(`markbase command for the agents' hooks: ${shim.path} runs ${shim.target}`);
    return { bin: shellWord(shim.path), sessionContext: true, reclaim: "all", env };
  }
  return { bin: (deps.pathBin ?? onPath)(env), env };
}

/** Install the hooks for the agents on this machine, logging what changed. */
export function ensureAuditHooks(deps: EnsureAuditHooksDeps): AuditHookResult[] {
  const env = deps.env ?? process.env;
  if (auditHooksOff(env)) {
    deps.log(`audit hooks: off (${AUDIT_HOOKS_ENV}=off) — an agent's direct file edits are credited to you`);
    return [];
  }
  if (!deps.signedIn) return [];
  const install = deps.install ?? installAuditHooks;
  let results: AuditHookResult[];
  try {
    results = install(hookOptions(deps, env));
  } catch (e) {
    deps.log(`couldn't add the audit hooks: ${e instanceof Error ? e.message : String(e)}`);
    return [];
  }
  for (const r of results) {
    if (r.status === "installed" && r.added > 0) {
      deps.log(`audit hooks added for ${r.name} (${r.path}): its edits in a vault are now attributed to it`);
    } else if (r.status === "installed") {
      deps.log(`audit hooks for ${r.name} (${r.path}) now run the markbase that comes with this app`);
    } else if (r.status === "skipped" || r.status === "failed") {
      deps.log(`audit hooks not added for ${r.name}: ${r.detail}`);
    }
  }
  // Only for hooks added this launch: the reminder on every launch would bury
  // the log, and the CLI's installers repeat it for hooks already in place.
  for (const note of hookApprovals(results.filter((r) => r.status === "installed"))) deps.log(note);
  return results;
}
