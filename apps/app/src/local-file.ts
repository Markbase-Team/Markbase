// Reading a markdown file for a file window.
//
// Split out of main.ts for the one thing about it that needs testing on its
// own: how a read that fails is reported. macOS refuses some reads outright —
// a file inside another app's sandbox container (a document WeChat saved, say)
// is "data from other apps" to TCC, and the answer is EPERM with no prompt —
// and the window has to say what happened and what to do, not print the
// errno. So the error travels with its code (see LocalFile in
// @markbase/docs/ui/ports), and the window chooses the words.
//
// The read is asynchronous on purpose: when macOS does ask the person before
// answering, a synchronous read would hold the main process — every window,
// every menu — until they had.

import { promises as fs } from "node:fs";
import { basename, dirname } from "node:path";
import type { LocalFile } from "@markbase/docs/ui/ports";

export type { LocalFile };

/** Bigger than this is not a document somebody meant to read in a window. */
export const MAX_VIEWABLE_BYTES = 8 * 1024 * 1024;

/**
 * System Settings, at the privacy pane that lists which files and app data
 * each app may read. Where a refused read is allowed.
 */
export const PRIVACY_FILES_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";

/** The errno names macOS answers with when it refuses a read, or a watch. */
const REFUSED = new Set(["EPERM", "EACCES"]);

/**
 * What the window says when its file's folder cannot be watched. A folder
 * macOS keeps from this app (another app's data: the file itself was let
 * through, its folder is not) gets a sentence rather than the errno and a
 * path three lines long.
 */
export function describeWatchError(e: Error): string {
  const code = (e as NodeJS.ErrnoException).code;
  const why = REFUSED.has(code ?? "") ? "macOS won't let it watch this folder." : e.message;
  return `Changes made outside Markbase won't show up here: ${why}`;
}

/** The two filesystem calls a read makes; swapped for a fake in tests. */
export interface FileReads {
  stat(path: string): Promise<{ size: number }>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
}

/** Read the file a window shows. Never throws: a failure is in the answer. */
export async function readLocalFile(
  filePath: string,
  { maxBytes = MAX_VIEWABLE_BYTES, io = fs }: { maxBytes?: number; io?: FileReads } = {}
): Promise<LocalFile> {
  const base = { path: filePath, dir: dirname(filePath), name: basename(filePath) };
  try {
    const { size } = await io.stat(filePath);
    if (size > maxBytes) {
      return {
        ...base,
        content: "",
        error: `This file is ${Math.round(size / 1024 / 1024)}MB. The viewer stops at ${maxBytes / 1024 / 1024}MB.`,
      };
    }
    return { ...base, content: await io.readFile(filePath, "utf8") };
  } catch (e) {
    const failed: LocalFile = { ...base, content: "", error: e instanceof Error ? e.message : String(e) };
    // The errno name, when the failure had one: what the window decides by.
    const code = e instanceof Error ? (e as NodeJS.ErrnoException).code : undefined;
    if (typeof code === "string") failed.errorCode = code;
    return failed;
  }
}
