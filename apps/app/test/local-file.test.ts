import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_VIEWABLE_BYTES,
  PRIVACY_FILES_SETTINGS_URL,
  describeWatchError,
  readLocalFile,
  type FileReads,
} from "../src/local-file";

// How a file window's read is answered: the text, or why not — with the
// errno name, which is how the window tells a read macOS refused (EPERM on a
// file inside another app's data) from a file that is gone.

const dir = mkdtempSync(join(tmpdir(), "markbase-local-file-"));
const path = join(dir, "notes.md");
writeFileSync(path, "# Hi\n");

/** Filesystem calls that fail the way the caller says. */
function failing(error: Error | string): FileReads {
  return {
    stat: async () => {
      throw error;
    },
    readFile: async () => {
      throw error;
    },
  };
}

describe("readLocalFile", () => {
  it("reads the file, named and placed", async () => {
    expect(await readLocalFile(path)).toEqual({ path, dir, name: "notes.md", content: "# Hi\n" });
  });

  it("reports a missing file with its code", async () => {
    const gone = join(dir, "gone.md");
    const file = await readLocalFile(gone);
    expect(file).toMatchObject({ path: gone, content: "", errorCode: "ENOENT" });
    expect(file.error).toContain("ENOENT");
  });

  it("reports a read the system refused with its code", async () => {
    const refused = Object.assign(new Error("EPERM: operation not permitted, open 'x'"), { code: "EPERM" });
    const file = await readLocalFile(path, { io: failing(refused) });
    expect(file).toMatchObject({ error: refused.message, errorCode: "EPERM", content: "" });
    // The real thing, where the test is not root: a file nobody may read.
    if (process.getuid?.() !== 0) {
      const locked = join(dir, "locked.md");
      writeFileSync(locked, "secret");
      chmodSync(locked, 0o000);
      expect((await readLocalFile(locked)).errorCode).toBe("EACCES");
      rmSync(locked, { force: true });
    }
  });

  it("leaves the code out when the failure has none", async () => {
    expect(await readLocalFile(path, { io: failing(new Error("odd")) })).toEqual({
      path,
      dir,
      name: "notes.md",
      content: "",
      error: "odd",
    });
    expect((await readLocalFile(path, { io: failing("not even an error") })).error).toBe("not even an error");
  });

  it("stops at the viewer's size limit", async () => {
    const file = await readLocalFile(path, { maxBytes: 2 });
    expect(file.content).toBe("");
    expect(file.error).toBe(`This file is 0MB. The viewer stops at ${2 / 1024 / 1024}MB.`);
    expect(file.errorCode).toBeUndefined();
    expect(MAX_VIEWABLE_BYTES).toBe(8 * 1024 * 1024);
  });

  it("says a refused watch in a sentence, and any other as it came", () => {
    const refused = Object.assign(new Error("EPERM: operation not permitted, watch '/Users/me/Library/Containers/x'"), { code: "EPERM" });
    expect(describeWatchError(refused)).toBe(
      "Changes made outside Markbase won't show up here: macOS won't let it watch this folder."
    );
    expect(describeWatchError(new Error("too many open files"))).toBe(
      "Changes made outside Markbase won't show up here: too many open files"
    );
  });

  it("knows where a refused read is allowed", () => {
    expect(PRIVACY_FILES_SETTINGS_URL).toMatch(/^x-apple\.systempreferences:.*Privacy_FilesAndFolders$/);
  });
});
