import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { newestCodex, tooOld, updateCodex, updateCommand } from "../src/providers/codex/codexCli";

// On a Mac that had Codex 0.46 from Homebrew and npm, and 0.174 in the ChatGPT
// app, tasks for Codex came back with "Invalid request" (2027-01-01).

let root: string;
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "codex-cli-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

function program(dir: string, says: string, name = "codex"): string {
  mkdirSync(join(root, dir), { recursive: true });
  const file = join(root, dir, name);
  writeFileSync(file, `#!/bin/sh\n${says}\n`);
  chmodSync(file, 0o755);
  return file;
}
const path = (...dirs: string[]) => dirs.map((d) => join(root, d)).join(delimiter);

describe("which Codex runs", () => {
  it("is the newest on the computer, not the first on the PATH", async () => {
    program("brew", "echo codex-cli 0.46.0");
    const app = program("app", "echo codex-cli 0.174.0-alpha.17");
    program("npm", "echo codex-cli 0.99.9");
    expect(await newestCodex(path("brew", "app", "npm"))).toEqual({ file: app, version: [0, 174, 0] });
  });

  it("is the first of two as new, and one that does not say only when it is alone", async () => {
    const first = program("a", "echo codex-cli 0.180.0");
    program("b", "echo codex-cli 0.180.0");
    const silent = program("c", "exit 1");
    expect((await newestCodex(path("c", "a", "b")))?.file).toBe(first);
    expect(await newestCodex(path("c"))).toEqual({ file: silent, version: null });
    expect(await newestCodex(path("nowhere"))).toBeNull();
  });

  it("is too old below 0.130, and is let try when it does not say", () => {
    const is = (version: number[] | null) => tooOld({ file: "", version });
    expect([is([0, 46, 0]), is([0, 129, 9]), is([0, 130, 0]), is([1, 0, 0]), is(null)]).toEqual([true, true, false, false, false]);
  });
});

describe("updating it", () => {
  it("is done the way it was installed", () => {
    expect(updateCommand("/opt/homebrew/Caskroom/codex/0.46.0/codex-aarch64-apple-darwin")).toEqual({ command: "/opt/homebrew/bin/brew", args: ["upgrade", "--cask", "codex"] });
    expect(updateCommand("/opt/homebrew/Cellar/codex/0.46.0/bin/codex")).toEqual({ command: "/opt/homebrew/bin/brew", args: ["upgrade", "codex"] });
    expect(updateCommand("/x/v20/lib/node_modules/@openai/codex/bin/codex.js")).toEqual({ command: "npm", args: ["install", "-g", "--prefix", "/x/v20", "@openai/codex@latest"] });
    expect(updateCommand("/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex")).toBeNull();
  });

  it("runs npm beside it, and then the new one is what runs", async () => {
    const js = program("lib/node_modules/@openai/codex/bin", "echo codex-cli 0.46.0", "codex.js");
    mkdirSync(join(root, "bin"));
    symlinkSync(js, join(root, "bin", "codex"));
    program("bin", `[ "$*" = "install -g --prefix $(cd ${root} && pwd -P) @openai/codex@latest" ] || exit 1\nprintf '#!/bin/sh\\necho codex-cli 0.180.0 now\\n' > ${js}`, "npm");
    expect(tooOld((await newestCodex(path("bin")))!)).toBe(true);
    await updateCodex(path("bin"));
    expect((await newestCodex(path("bin")))?.version).toEqual([0, 180, 0]);
  });

  it("says why it did not work", async () => {
    const js = program("lib/node_modules/@openai/codex/bin", "echo codex-cli 0.46.0", "codex.js");
    mkdirSync(join(root, "bin"));
    symlinkSync(js, join(root, "bin", "codex"));
    program("bin", "echo 'npm error code EACCES' >&2\nexit 1", "npm");
    await expect(updateCodex(path("bin"))).rejects.toThrow("The update did not finish: npm error code EACCES");
    program("bin", "exit 0", "npm");
    await expect(updateCodex(path("bin"))).rejects.toThrow("Codex is still 0.46.0 after the update.");
  });
});
