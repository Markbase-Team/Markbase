// The copy of this CLI that ships inside the desktop app. Its launcher
// (apps/app/cli/markbase) sets MARKBASE_BUNDLED_CLI=1 and runs it on the
// app's Electron binary as Node. That copy updates with the app, and its
// process.execPath is the app, not a Node a service file could start, so
// `update` and `install-service` decline there and say why.

export const BUNDLED_ENV = "MARKBASE_BUNDLED_CLI";

export const BUNDLED_NOTE =
  "This markbase comes with the Markbase app and updates with it. For a terminal copy of your own: npm install -g @markbase/cli";

/** Is this the CLI inside the desktop app? */
export function bundledInApp(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[BUNDLED_ENV] === "1";
}
