// Holding an agent to what the person allowed it. macOS does it (its sandbox,
// through sandbox-exec), for the agent's process and for every command and tool
// server that one starts, so nothing depends on the agent asking first. A place
// that is off is refused before macOS would ask the person in Markbase's name.
//
// The last rule that matches wins. Reading a folder's or file's attributes stays
// allowed everywhere but for HIDDEN: programs look up each folder on the way to their own.

import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { DRIVES, HOME_FOLDERS, PERMISSIONS, type Permission, type Permissions } from "../core/permissions";

/** Turns a program to start into the same program, held to its permissions. */
export type Fence = (command: string, args: readonly string[]) => { command: string; args: string[] };

const SANDBOX = "/usr/bin/sandbox-exec";

/** Programs and their settings, which the agents and their commands cannot run without. */
const TOOLS = [
  ".agents", ".bash_profile", ".bashrc", ".bun", ".cache", ".cargo", ".config", ".deno", ".gitconfig", ".gitignore", ".gitignore_global", ".local", ".npm", ".npm-global",
  ".nvm", ".oh-my-zsh", ".profile", ".pyenv", ".rbenv", ".rustup", ".volta", ".zprofile", ".zshenv", ".zshrc",
  "anaconda3", "miniconda3", "miniforge3", "Library/pnpm", "Library/Python",
];
/** What the agents keep for themselves: sign-ins, conversations, caches. */
const OWN = [
  ".claude", ".claude.json", ".codex", ".grok", ".markbaseConfig", ".cache", ".npm/_cacache", ".npm/_logs",
  ".local/share/claude", ".local/state/claude", "Library/Caches/claude-cli-nodejs",
  // Taken by every tool server that uvx starts. What is beside it are programs, which stay closed to writing.
  ".local/share/uv/tools/.lock",
  // Where they keep them signed in. macOS asks before one program reads what another saved there.
  "Library/Keychains",
];
/** A hook written here would run outside the fence, the next time the agent is started in a terminal. */
const SETTINGS = [".claude/settings.json", ".claude/settings.local.json", ".claude/hooks", ".codex/hooks.json", ".grok/hooks"];

/**
 * Among the secrets, what is to look as if it were not there: Yarn 1 reads
 * this file if it exists, and stops altogether when it cannot.
 */
const HIDDEN = [".npmrc"];

const TEMPORARY = ["/private/tmp", "/private/var/tmp", "/private/var/folders", "/dev"];

export interface FenceOptions {
  /** The vaults on this Mac, and the folder it works in: always open to it. */
  workspaces: readonly string[];
  /** Never open to it, whatever is on: Markbase's own settings. */
  never?: readonly string[];
  home?: string;
}

const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

const quoted = (path: string): string => `"${path.replace(/[\\"]/g, "\\$&")}"`;
const under = (paths: readonly string[]): string => paths.map((p) => `(subpath ${quoted(p)})`).join(" ");

/** Paths in `home` that go on as `pattern` says. */
const matching = (home: string, pattern: string): string => `(regex #"^${home.replace(/[.*+?^${}()|[\]\\"]/g, "\\$&")}${pattern}")`;

/** The rules, in the sandbox's own language. */
export function fenceRules(on: Permissions, { workspaces, never = [], home: given = homedir() }: FenceOptions): string {
  const home = real(given);
  const inHome = (names: readonly string[]) => names.map((n) => join(home, n));
  const writes = on.has("edit");
  const open = (paths: readonly string[]) => `(allow file-read-data ${writes ? "file-write* " : ""}${under(paths)})`;
  const shut = (paths: readonly string[]) => `(deny file-read-data file-write* ${under(paths)})`;
  const place = (p: Permission, paths: readonly string[]) => (on.has(p) ? open(paths) : shut(paths));
  // The home folder itself, or one it is in, is not a workspace: it would open all of it.
  const work = workspaces.map(real).filter((w) => relative(w, home).startsWith(".."));

  return [
    "(version 1)",
    "(allow default)",
    ...(writes ? [] : ["(deny file-write*)"]),
    `(allow file-write* ${under(TEMPORARY)})`,
    shut(["/Users", home]),
    ...(on.has("home") ? [open([home])] : []),
    place("drives", DRIVES),
    ...PERMISSIONS.filter((p) => p !== "secrets").flatMap((p) => (HOME_FOLDERS[p] ? [place(p, inHome(HOME_FOLDERS[p]))] : [])),
    `(allow file-read-data ${under(inHome(TOOLS))})`,
    // The second are the temporary files it writes beside .claude.json, and the logs tool servers keep.
    `(allow file-read-data file-write* ${under(inHome(OWN))} ${matching(home, "/\\.claude\\.json")} ${matching(home, "/\\.[^/]+/logs(/|$)")})`,
    // After what is open to it, since some of these are in there.
    place("secrets", inHome(HOME_FOLDERS.secrets!)),
    ...(on.has("secrets") ? [] : [
          `(deny file-read-metadata ${under(inHome(HIDDEN))})`,
          // What access() asks, and so Node's existsSync. An unknown name would stop the agent, so a macOS without it goes without.
          `(if (defined? 'file-test-existence) (deny file-test-existence ${under(inHome(HIDDEN))}))`,
        ]),
    ...(work.length > 0 ? [`(allow file-read-data file-write* ${under(work)})`] : []),
    `(deny file-write* ${under(inHome(SETTINGS))})`,
    ...(never.length > 0 ? [shut(never.map(real))] : []),
    // What another program does for it is not held to these rules.
    ...(on.has("control")
      ? []
      : [
          "(deny appleevent-send)",
          "(deny lsopen)",
          "(deny job-creation)",
          `(deny process-exec ${["/bin/launchctl", "/usr/bin/at", "/usr/bin/crontab"].map((p) => `(literal ${quoted(p)})`).join(" ")})`,
          `(deny network-outbound (literal "/private/var/run/docker.sock") ${under(inHome([".docker/run", ".colima", ".orbstack/run"]))})`,
        ]),
    ...(on.has("secrets") ? [] : [`(deny network-outbound (regex #"^/private/tmp/com\\.apple\\.launchd\\.[^/]+/Listeners$"))`]),
  ].join("\n");
}

export function fenceFor(on: Permissions, options: FenceOptions): Fence {
  const rules = fenceRules(on, options);
  // The program itself can be in a folder that is off: one built from its source, say.
  return (command, args) => ({ command: SANDBOX, args: ["-p", `${rules}\n(allow file-read-data (literal ${quoted(real(command))}))`, command, ...args] });
}

/** Can agents be held to permissions on this computer? */
export const canFence = (platform: NodeJS.Platform = process.platform): boolean => platform === "darwin";
