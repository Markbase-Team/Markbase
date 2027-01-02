import { useEffect, useMemo, useState } from "react";
import { parseFeatures, visibleSidebar } from "@markbase/registry/runtime";
import { AccountMenu } from "@markbase/ui/account-menu";
import { AppRail } from "@markbase/ui/app-rail";
import type { AgentsBridge, ClaudeBridge, DefaultOpenerBridge, InstanceBridge } from "../../preload";
import { SettingsDialog } from "./settings-dialog";

// This shell's main sidebar: the shared AppRail with what only the desktop app
// has — which entries it can open itself, and a footer for the signed-in user.
// The footer is the shared AccountMenu: Settings (which instance the app is on,
// the Claude account) and Log out. It offered "Switch account" for a day, which re-ran the sign-in flow
// — but the window still held the site session, so the same account came
// straight back and nothing visibly happened. Logging out forgets the key and
// clears that session; the next sign-in starts from the login form, with
// whichever account.
//
// Every shipped feature is listed, the same as on the website, so the app reads
// as one product; the ones this app does not draw yet are tagged rather than
// hidden, which also says where the desktop is going. No viewer filtering: the
// list is inlined at build time (vite.config.mts), and the API, not the rail,
// decides what a key may touch.

/** Sidebar entry ids this app opens itself. Everything else is "coming soon". */
const AVAILABLE: ReadonlySet<string> = new Set(["documents", "connections", "developer"]);

export function DesktopRail({
  userName,
  signOut,
  onSignedOut,
  instance,
  agents,
  claude,
  defaultOpener,
  openExternal,
  onOpenSettings,
}: {
  userName: string;
  /** Forget this app's key and stop syncing. */
  signOut: () => Promise<void>;
  /** The log-out finished; the surface re-reads who it is for (nobody, now). */
  onSignedOut: () => void;
  /** Which instance this app is on. */
  instance: InstanceBridge;
  agents: AgentsBridge;
  /** Who is signed in to Claude, and signing in and out of it. */
  claude: ClaudeBridge;
  /** Opening .md files with this app. */
  defaultOpener: DefaultOpenerBridge;
  openExternal: (url: string) => void;
  /** Main asks for Settings from the tray or the Vaults menu. */
  onOpenSettings: (cb: () => void) => () => void;
}) {
  // Inlined by the build from the feature manifests, like the website's.
  const entries = useMemo(
    () => visibleSidebar(parseFeatures(process.env.MARKBASE_FEATURES_JSON)),
    []
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => onOpenSettings(() => setSettingsOpen(true)), [onOpenSettings]);

  return (
    <AppRail
      entries={entries}
      available={AVAILABLE}
      footer={<AccountMenu name={userName} onSettings={() => setSettingsOpen(true)} onLogOut={() => void signOut().then(onSignedOut)} />}
    >
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        userName={userName}
        instance={instance}
        agents={agents}
        claude={claude}
        defaultOpener={defaultOpener}
        openExternal={openExternal}
        signOut={signOut}
        onSignedOut={onSignedOut}
      />
    </AppRail>
  );
}
