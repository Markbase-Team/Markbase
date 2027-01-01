// Clears the updater's leftover launchd job after a quit.
//
// Squirrel.Mac hands each downloaded update to launchd as a job named
// `<bundle id>.ShipIt`. The job waits for the app to exit, installs the update
// and exits, but launchd keeps it registered until logout. macOS 27 counts a
// registered job as the app still running: the Dock keeps the icon and labels
// it "Running in Background" though no Markbase process is left.
//
// The install happens AFTER the app has quit, so nothing in the app can clean
// up behind it. A small shell process outlives the app instead: it waits for
// the job to finish, removes it, and exits. Its own exit also makes macOS look
// again at whether anything of the app is left, which is what clears the Dock.
//
// Only a job that finished cleanly is removed. One still installing is waited
// for, and one that failed is left to launchd, which retries it.
//
// Squirrel.Mac's own fix is https://github.com/Squirrel/Squirrel.Mac/pull/331.
// With an Electron that has it, this finds no job and exits at once; delete it.
//
// Nothing here imports electron, so the script runs in tests against a fake
// launchctl.

import { spawn } from "node:child_process";
import { LAUNCH_AGENT_LABEL } from "./launch-agent";

/** The updater's job: Squirrel appends this to the bundle id. */
export const SHIPIT_LABEL = `${LAUNCH_AGENT_LABEL}.ShipIt`;

/** One look a second for five minutes. An install takes a second or two. */
const LOOKS = 300;
const SECONDS_BETWEEN_LOOKS = 1;

// $0 launchctl, $1 job label, $2 looks, $3 seconds between looks. The fields
// are matched with their single leading tab: launchctl nests others of the
// same name deeper.
const SCRIPT = `
tab=$(printf '\\t')
n=0
while [ "$n" -lt "$2" ]; do
  job=$("$0" print "gui/$(id -u)/$1" 2>/dev/null) || exit 0
  if printf '%s\\n' "$job" | grep -q "^\${tab}state = not running$" &&
     printf '%s\\n' "$job" | grep -q "^\${tab}last exit code = 0$"; then
    "$0" remove "$1"
    sleep "$3"
    exit 0
  fi
  n=$((n + 1))
  sleep "$3"
done
`;

export interface ShipItCleanup {
  launchctl: string;
  label: string;
  looks: number;
  secondsBetweenLooks: number;
}

/** The arguments for /bin/sh. */
export function shipItCleanupArgs(c: ShipItCleanup): string[] {
  return ["-c", SCRIPT, c.launchctl, c.label, String(c.looks), String(c.secondsBetweenLooks)];
}

/**
 * Start the cleanup and let go of it. `detached` puts it in a session of its
 * own: when the login agent started the app, launchd ends whatever is left in
 * the app's process group once the app exits.
 */
export function clearShipItJobAfterQuit(onError: (message: string) => void): void {
  const child = spawn(
    "/bin/sh",
    shipItCleanupArgs({
      launchctl: "/bin/launchctl",
      label: SHIPIT_LABEL,
      looks: LOOKS,
      secondsBetweenLooks: SECONDS_BETWEEN_LOOKS,
    }),
    { cwd: "/", detached: true, stdio: "ignore" }
  );
  child.on("error", (e) => onError(e.message));
  child.unref();
}
