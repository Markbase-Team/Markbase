// The agents a person installed themselves: where their program is on this
// machine, and starting it.

import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { InstalledAgent } from "../core/agents";
import { getEnhancedPath } from "../utils/env";
import { resolveWindowsCmdShimSpawnSpec } from "../utils/windowsCmdShim";
import { JsonRpc } from "./jsonRpc";

/** An app opened from the Dock has almost no PATH, so the usual places are added; these are the agents' own. */
export function searchPath(): string {
  return [getEnhancedPath(), join(homedir(), ".grok", "bin"), join(homedir(), ".npm-global", "bin")].join(delimiter);
}

const EXTENSIONS = process.platform === "win32" ? [".exe", ".cmd"] : [""];

/** The full path of every copy of an agent's program, in the order of the path. */
export function findAgentClis(agent: InstalledAgent, path = searchPath()): string[] {
  const found = new Set<string>();
  for (const dir of path.split(delimiter)) {
    if (!dir) continue;
    for (const ext of EXTENSIONS) {
      const file = join(dir, agent + ext);
      try {
        accessSync(file, constants.X_OK);
        if (statSync(file).isFile()) found.add(file);
      } catch {
        // Not here.
      }
    }
  }
  return [...found];
}

/** The one a terminal would run, or null where it is not installed. */
export const findAgentCli = (agent: InstalledAgent, path?: string): string | null => findAgentClis(agent, path)[0] ?? null;

export class NotInstalledError extends Error {}

/** Start an agent's program and talk to it. */
export function startAgentCli(agent: InstalledAgent, args: string[], cwd: string, command = findAgentCli(agent)): JsonRpc {
  if (!command) throw new NotInstalledError(`${agent} is not installed on this machine.`);
  const spec = resolveWindowsCmdShimSpawnSpec({ command, args });
  const child = spawn(spec.command, spec.args, {
    cwd,
    env: { ...process.env, PATH: searchPath() },
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
    ...(spec.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
  });
  return new JsonRpc({
    stdin: child.stdin,
    stdout: child.stdout,
    onExit: (cb) => {
      let said = false;
      const once = (code: number | null, signal: NodeJS.Signals | null) => {
        if (said) return;
        said = true;
        cb({ code, signal });
      };
      // "close", not "exit": by then its last lines have been read.
      child.on("close", once);
      child.on("error", () => once(null, null));
    },
    kill: () => void child.kill("SIGTERM"),
  });
}
