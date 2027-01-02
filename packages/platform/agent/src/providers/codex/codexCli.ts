// Which Codex to run. A Mac often has several (Homebrew's, npm's, the one in
// the ChatGPT app), and the first on the PATH may be a year old: the newest is
// the one that knows our requests and the models the account may use.

import { execFile } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { NotInstalledError, findAgentClis, searchPath } from "../../runtime/installedCli";
import { resolveWindowsCmdShimSpawnSpec } from "../../utils/windowsCmdShim";

const run = promisify(execFile);

/** The oldest Codex that took every request of ours (tried January 2, 2027). 0.46 answers "Invalid request" to the first. */
const OLDEST = [0, 130, 0];
const VERSION_WAIT_MS = 10_000;
const UPDATE_WAIT_MS = 10 * 60_000;

const inApps = (apps: string) => [
  join(apps, "ChatGPT.app", "Contents", "Resources", "codex-cli", "bin"),
  join(apps, "Codex.app", "Contents", "Resources"),
];
const codexPath = () => [searchPath(), ...(process.platform === "darwin" ? [...inApps("/Applications"), ...inApps(join(homedir(), "Applications"))] : [])].join(delimiter);

export interface CodexCli {
  file: string;
  /** Null when it does not say: it is let try. */
  version: number[] | null;
}

const isOlder = (a: number[], b: number[]): boolean => {
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && a[at] < b[at];
};

export const tooOld = ({ version }: CodexCli): boolean => version !== null && isOlder(version, OLDEST);

/** What each program said, until the file is another one: an update replaces it. */
const said = new Map<string, number[] | null>();

async function versionOf(file: string): Promise<number[] | null> {
  const real = realpathSync(file);
  const key = `${real} ${statSync(real).mtimeMs}`;
  const known = said.get(key);
  if (known) return known;
  const spec = resolveWindowsCmdShimSpawnSpec({ command: file, args: ["--version"] });
  const version = await run(spec.command, spec.args, {
    env: { ...process.env, PATH: searchPath() },
    timeout: VERSION_WAIT_MS,
    windowsHide: true,
    ...(spec.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
  }).then(
    ({ stdout }) => /(\d+)\.(\d+)\.(\d+)/.exec(stdout)?.slice(1).map(Number) ?? null,
    () => null
  );
  said.set(key, version);
  return version;
}

/** The newest Codex on this machine; null when there is none. Of two as new, the first on the PATH. */
export async function newestCodex(path = codexPath()): Promise<CodexCli | null> {
  const all = await Promise.all(findAgentClis("codex", path).map(async (file) => ({ file, version: await versionOf(file) })));
  return all.reduce<CodexCli | null>((best, one) => (!best || (one.version && (!best.version || isOlder(best.version, one.version))) ? one : best), null);
}

/** The command that updates this copy, the way it was installed; null where we cannot tell. */
export function updateCommand(file: string): { command: string; args: string[] } | null {
  const brew = /^(.+)\/(Caskroom|Cellar)\/codex\//.exec(file);
  if (brew) return { command: `${brew[1]}/bin/brew`, args: ["upgrade", ...(brew[2] === "Caskroom" ? ["--cask"] : []), "codex"] };
  const npm = /^(.+)\/lib\/node_modules\/@openai\/codex\//.exec(file);
  if (!npm) return null;
  const own = `${npm[1]}/bin/npm`;
  return { command: existsSync(own) ? own : "npm", args: ["install", "-g", "--prefix", npm[1], "@openai/codex@latest"] };
}

/** Update the Codex we would run. Throws with what to tell the person when it did not work. */
export async function updateCodex(path = codexPath()): Promise<void> {
  const cli = await newestCodex(path);
  if (!cli) throw new NotInstalledError("Codex is not installed on this machine.");
  const how = updateCommand(realpathSync(cli.file));
  if (!how) throw new Error("Markbase can't tell how this Codex was installed.");
  try {
    await run(how.command, how.args, { env: { ...process.env, PATH: searchPath() }, timeout: UPDATE_WAIT_MS });
  } catch (e) {
    const { stderr, message } = e as Error & { stderr?: string };
    const why = stderr?.trim().split("\n").filter((line) => /error/i.test(line)).at(-1) ?? message.split("\n")[0];
    throw new Error(`The update did not finish: ${why}`);
  }
  const now = await newestCodex(path);
  if (now && tooOld(now)) throw new Error(`Codex is still ${now.version?.join(".")} after the update.`);
}
