// Auto-update from GitHub Releases (electron-updater + Squirrel.Mac).
//
// The app looks for a new release a little after launch and every few hours
// after that, and downloads it in the background. When it is ready the person
// is told once, by a notification, and the app menu and the tray keep a
// "Restart to Update" item until they take it. Nothing restarts on its own: an
// update put off is installed the next time they quit (autoInstallOnAppQuit)
// and is there on the next launch.
//
// A notification, NOT a dialog. A dialog with no parent window takes the
// keyboard the moment it appears, so someone typing in a document who presses
// Return answers it — and "Restart Now" restarts the app under them (seen in
// testing: the dialog was answered within seconds without anyone meaning to).
// The "Restart Now / Later" question is only asked once they click the
// notification or the menu item, when it is the thing they are looking at.
//
// The feed is the latest release of Markbase-Team/Markbase — electron-builder
// writes it into the app as app-update.yml from package.json build.publish.
// Each release carries latest-mac.yml and the zip it names; Squirrel.Mac
// installs from the zip, never the DMG. See apps/app/README.md.

import { app, dialog, Notification, type MenuItemConstructorOptions } from "electron";
import { autoUpdater, type UpdateInfo } from "electron-updater";
import {
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_FIRST_CHECK_DELAY_MS,
  updateFeedOverride,
  updateMenuItem,
  type UpdateMenuItem,
  type UpdateState,
} from "./update-state";

export interface UpdaterDeps {
  log: (message: string) => void;
  /** The state changed: rebuild whatever shows it (the app menu). */
  onChange: () => void;
  /**
   * Called just before quitAndInstall. Squirrel closes every window BEFORE
   * before-quit fires, so the host must already know a quit is under way —
   * otherwise the main window's close-to-hide stops it.
   */
  beforeRestart: () => void;
}

export interface Updater {
  /** False in development builds, where there is nothing to update. */
  active: boolean;
  state: () => UpdateState;
  /** The menu item for the current state, or null when the updater is off. */
  menuItem: () => UpdateMenuItem | null;
  /** Look now. `manual` answers even when there is nothing new. */
  check: (manual: boolean) => void;
  /** Ask, then quit and relaunch into the downloaded update. */
  restart: () => void;
}

export function startUpdater(deps: UpdaterDeps): Updater {
  let state: UpdateState = { kind: "idle" };
  const set = (next: UpdateState): void => {
    state = next;
    deps.onChange();
  };

  if (!app.isPackaged) {
    return {
      active: false,
      state: () => state,
      menuItem: () => null,
      check: () => {},
      restart: () => {},
    };
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = {
    info: (m: string) => deps.log(`updater: ${m}`),
    warn: (m: string) => deps.log(`updater: ${m}`),
    error: (m: string) => deps.log(`updater error: ${m}`),
    // Few lines per update, and the only record of Squirrel's side of it.
    debug: (m: string) => deps.log(`updater: ${m}`),
  };
  const override = updateFeedOverride(process.env);
  if (override) {
    deps.log(`updater: using MARKBASE_UPDATE_URL ${override}`);
    autoUpdater.setFeedURL({ provider: "generic", url: override });
  }

  // A check the person asked for gets an answer either way; the background ones
  // stay quiet unless there is something to restart into.
  let manualCheck = false;
  // One "ready" notification per version, not one per periodic check.
  let announced: string | null = null;
  // Held so it is not collected — a collected notification drops its click.
  let notice: Notification | null = null;

  autoUpdater.on("checking-for-update", () => {
    if (state.kind !== "ready") set({ kind: "checking" });
  });
  autoUpdater.on("update-not-available", () => {
    set({ kind: "idle" });
    if (manualCheck) {
      manualCheck = false;
      void dialog.showMessageBox({
        type: "info",
        message: "You're up to date",
        detail: `Markbase ${app.getVersion()} is the newest version.`,
      });
    }
  });
  autoUpdater.on("update-available", (info: UpdateInfo) => {
    if (manualCheck) {
      manualCheck = false;
      // They just clicked Check for Updates, so a dialog is what they expect.
      void dialog.showMessageBox({
        type: "info",
        message: `Markbase ${info.version} is available`,
        detail: "It's downloading. You'll be told when it's ready.",
      });
    }
    set({ kind: "downloading", version: info.version, percent: 0 });
  });
  autoUpdater.on("download-progress", (p: { percent: number }) => {
    if (state.kind !== "downloading") return;
    // The menu is rebuilt on change; every 10% is plenty.
    if (Math.floor(p.percent / 10) === Math.floor(state.percent / 10)) {
      state = { ...state, percent: p.percent };
      return;
    }
    set({ ...state, percent: p.percent });
  });
  autoUpdater.on("update-downloaded", (info: UpdateInfo) => {
    set({ kind: "ready", version: info.version });
    if (announced === info.version || !Notification.isSupported()) return;
    announced = info.version;
    notice = new Notification({
      title: `Markbase ${info.version} is ready`,
      body: "Click to restart and update. It also installs when you quit.",
    });
    notice.on("click", () => askToRestart(info.version));
    notice.show();
  });
  autoUpdater.on("error", (err: Error) => {
    deps.log(`updater error: ${err.message}`);
    // A failed check after an update is ready leaves the update ready.
    if (state.kind !== "ready") set({ kind: "error", message: err.message });
    if (manualCheck) {
      manualCheck = false;
      void dialog.showMessageBox({
        type: "warning",
        message: "Couldn't check for updates",
        detail: err.message,
      });
    }
  });

  const check = (manual: boolean): void => {
    // Busy, or already holding an update: a new check would only restart it.
    if (state.kind === "checking" || state.kind === "downloading" || state.kind === "ready") return;
    manualCheck = manual;
    autoUpdater.checkForUpdates().catch((err: Error) => {
      // Reported through the "error" event as well; this only keeps the
      // rejection from going unhandled.
      deps.log(`updater: check failed: ${err.message}`);
    });
  };

  // Asked only from a click (the notification, or the menu item), so the
  // person is looking at it. A file window with unsaved edits still holds the
  // quit until they are written (see openViewer in main.ts). Once an update
  // is ready it stays ready until the app quits, so there is nothing to
  // re-check here.
  const askToRestart = (version: string): void => {
    void dialog
      .showMessageBox({
        type: "info",
        message: `Restart to update to Markbase ${version}?`,
        detail: "Markbase will quit and open again. Or keep working: it installs the next time you quit.",
        buttons: ["Restart Now", "Later"],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response !== 0) return;
        deps.beforeRestart();
        autoUpdater.quitAndInstall();
      });
  };

  setTimeout(() => check(false), UPDATE_FIRST_CHECK_DELAY_MS);
  setInterval(() => check(false), UPDATE_CHECK_INTERVAL_MS);

  return {
    active: true,
    state: () => state,
    menuItem: () => updateMenuItem(state),
    check,
    // From the menu item, which offers it only once an update is ready.
    restart: () => {
      if (state.kind === "ready") askToRestart(state.version);
    },
  };
}

/**
 * The updater's line in the app menu and the tray: "Check for Updates…", its
 * progress, or "Restart to Update" once a release has downloaded. Nothing in a
 * development build, which has no feed.
 */
export function updateMenuEntries(updater: Updater | null): MenuItemConstructorOptions[] {
  const item = updater?.menuItem();
  if (!item) return [];
  return [
    {
      label: item.label,
      enabled: item.enabled,
      click: () => {
        if (item.action === "restart") updater?.restart();
        else if (item.action === "check") updater?.check(true);
      },
    },
  ];
}
