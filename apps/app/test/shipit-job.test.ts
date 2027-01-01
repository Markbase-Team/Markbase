import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pkg from "../package.json";

const spawned = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: spawned.spawn,
}));

import { clearShipItJobAfterQuit, SHIPIT_LABEL, shipItCleanupArgs } from "../src/shipit-job";

/** What `launchctl print` says, cut to the shape that matters: the nested
 *  fields carry the same names as the top-level ones. */
function job(state: string, lastExit: string): string {
  return [
    `gui/501/${SHIPIT_LABEL} = {`,
    "\tactive count = 0",
    `\tstate = ${state}`,
    "\truns = 1",
    `\tlast exit code = ${lastExit}`,
    "\tresource coalition = {",
    "\t\tstate = not running",
    "\t\tlast exit code = 0",
    "\t}",
    "}",
  ].join("\n");
}

describe("the updater's leftover job", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "shipit-job-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** Run the real script against a launchctl that answers each look in turn,
   *  and "no such job" after the last. Returns the calls it got. */
  function run(answers: string[]): string[] {
    answers.forEach((a, i) => writeFileSync(join(dir, `answer-${i + 1}`), a));
    const launchctl = join(dir, "launchctl");
    writeFileSync(
      launchctl,
      `#!/bin/sh
echo "$1 $2" >> "${dir}/calls"
[ "$1" = print ] || exit 0
n=$(grep -c '^print' "${dir}/calls")
[ -f "${dir}/answer-$n" ] || exit 113
cat "${dir}/answer-$n"
`
    );
    chmodSync(launchctl, 0o755);
    execFileSync(
      "/bin/sh",
      shipItCleanupArgs({ launchctl, label: SHIPIT_LABEL, looks: 3, secondsBetweenLooks: 0 })
    );
    const calls = join(dir, "calls");
    return existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [];
  }
  const print = `print gui/${process.getuid?.()}/${SHIPIT_LABEL}`;
  const remove = `remove ${SHIPIT_LABEL}`;

  it("is removed once it has finished", () => {
    expect(run([job("not running", "0")])).toEqual([print, remove]);
  });

  it("is waited for while it installs, then removed", () => {
    const installing = job("running", "(never exited)");
    expect(run([installing, installing, job("not running", "0")])).toEqual([print, print, print, remove]);
  });

  it("is left alone when it failed, so launchd can retry the install", () => {
    const failed = job("not running", "1");
    expect(run([failed, failed, failed])).toEqual([print, print, print]);
  });

  it("is left alone while it is still installing when the looks run out", () => {
    const installing = job("running", "0");
    expect(run([installing, installing, installing, installing])).toEqual([print, print, print]);
  });

  it("needs nothing done when there is none", () => {
    expect(run([])).toEqual([print]);
  });
});

describe("clearShipItJobAfterQuit", () => {
  it("names the job Squirrel names, from the app's bundle id", () => {
    expect(SHIPIT_LABEL).toBe(`${pkg.build.appId}.ShipIt`);
  });

  it("outlives the app, and reports a failed start", () => {
    const child = { on: vi.fn(), unref: vi.fn() };
    spawned.spawn.mockReturnValue(child);
    const onError = vi.fn();
    clearShipItJobAfterQuit(onError);
    const [bin, args, options] = spawned.spawn.mock.calls[0];
    expect(bin).toBe("/bin/sh");
    expect(args.slice(2)).toEqual(["/bin/launchctl", SHIPIT_LABEL, "300", "1"]);
    expect(options).toEqual({ cwd: "/", detached: true, stdio: "ignore" });
    expect(child.unref).toHaveBeenCalled();
    const [event, handler] = child.on.mock.calls[0];
    expect(event).toBe("error");
    handler(new Error("no sh"));
    expect(onError).toHaveBeenCalledWith("no sh");
  });
});
