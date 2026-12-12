import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { markbaseHome } from "./vault/markbase-home";

// The markbase CLI that ships inside the desktop app, and the one path the
// agents' hooks call it by.
//
// The app carries its own CLI build (Contents/Resources/cli/markbase, a
// launcher that runs cli.mjs on the app's Electron binary as Node), built from
// the same commit as the app, so an app update brings a matching CLI. The
// hooks do not call that launcher directly: the app can be moved, run from its
// DMG, or translocated by macOS, and every move would change every hook
// command (and Codex asks the person to approve a changed command again).
// They call a small shim at a fixed path instead, which the app rewrites at
// each launch to point at wherever it now is.
//
// When the app is gone the shim does nothing, prints nothing and exits 0: an
// agent's tool call is never blocked or cluttered by a hook whose CLI went
// away. A `markbase audit install` from the npm CLI then takes those hooks
// back (deadHookBin in audit-hooks).

/** Where the shim lives: a fixed path in Markbase's own folder. */
export function appCliShimPath(home: string = markbaseHome()): string {
  return join(home, "bin", "markbase");
}

/** A path inside single quotes, for a line of sh. */
function quoted(path: string): string {
  return `'${path.replace(/'/g, `'\\''`)}'`;
}

/** The shim's text: run the app's CLI when it is there, else exit 0 quietly. */
export function appCliShim(launcher: string): string {
  return [
    "#!/bin/sh",
    "# Written by the Markbase app at each launch: runs the markbase CLI that",
    "# ships inside the app. With the app gone it does nothing, so an agent's",
    "# hooks never fail or print anything.",
    `cli=${quoted(launcher)}`,
    '[ -x "$cli" ] || exit 0',
    'exec "$cli" "$@"',
    "",
  ].join("\n");
}

/** The launcher a shim points at, or null when the file is not one. */
export function appCliShimTarget(shim: string): string | null {
  let text: string;
  try {
    text = readFileSync(shim, "utf8");
  } catch {
    return null;
  }
  const line = /^cli='((?:[^']|'\\'')*)'$/m.exec(text);
  return line ? line[1].replace(/'\\''/g, "'") : null;
}

/**
 * Is this app path one that goes away: a DMG mounted under /Volumes, or the
 * random read-only copy macOS runs a quarantined app from (App Translocation)?
 */
export function isEphemeralAppPath(path: string): boolean {
  return path.startsWith("/Volumes/") || path.includes("/AppTranslocation/");
}

export interface AppCliShimResult {
  /** The shim's path: what the hooks call. */
  path: string;
  /** The launcher it now points at. */
  target: string;
  /** Whether this call wrote it. */
  changed: boolean;
}

/**
 * Point the shim at this app's launcher. An app running from a DMG or a
 * translocated copy keeps a shim that already points at an installed app
 * still on disk: the copy it runs from goes away, the installed one does not.
 */
export function ensureAppCliShim(launcher: string, shim: string = appCliShimPath()): AppCliShimResult {
  const current = appCliShimTarget(shim);
  if (current !== null && current !== launcher && isEphemeralAppPath(launcher) && !isEphemeralAppPath(current) && existsSync(current)) {
    return { path: shim, target: current, changed: false };
  }
  if (current === launcher) return { path: shim, target: launcher, changed: false };
  mkdirSync(dirname(shim), { recursive: true });
  writeFileSync(shim, appCliShim(launcher));
  chmodSync(shim, 0o755);
  return { path: shim, target: launcher, changed: true };
}
