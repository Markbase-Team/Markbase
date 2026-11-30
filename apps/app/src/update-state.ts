// What the auto-updater is doing, and what the menus say about it.
//
// Kept apart from updater.ts, which drives electron-updater, so the parts that
// decide what a person sees can be tested without Electron.

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "downloading"; version: string; percent: number }
  | { kind: "ready"; version: string }
  | { kind: "error"; message: string };

/** How often a running app looks for a new release, after the launch check. */
export const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

/** The launch check waits this long, so it does not compete with start-up. */
export const UPDATE_FIRST_CHECK_DELAY_MS = 15_000;

export interface UpdateMenuItem {
  label: string;
  enabled: boolean;
  /** What a click does: look for an update now, or restart into the one waiting. */
  action: "check" | "restart" | "none";
}

/** The one menu item (app menu and tray) that reports and acts on the updater. */
export function updateMenuItem(state: UpdateState): UpdateMenuItem {
  switch (state.kind) {
    case "checking":
      return { label: "Checking for Updates…", enabled: false, action: "none" };
    case "downloading":
      return {
        label: `Downloading Markbase ${state.version}… ${Math.round(state.percent)}%`,
        enabled: false,
        action: "none",
      };
    case "ready":
      return { label: `Restart to Update to ${state.version}`, enabled: true, action: "restart" };
    case "idle":
    case "error":
      return { label: "Check for Updates…", enabled: true, action: "check" };
  }
}

/**
 * Where updates come from. Normally GitHub Releases, as baked into the app by
 * electron-builder (app-update.yml, from package.json build.publish). Setting
 * MARKBASE_UPDATE_URL points a packaged app at a plain folder of release files
 * instead — latest-mac.yml plus the zip it names — which is how the update path
 * is tested without publishing a release (see README).
 */
export function updateFeedOverride(env: Record<string, string | undefined>): string | null {
  const raw = env.MARKBASE_UPDATE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}
