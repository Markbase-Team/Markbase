// Reading what the person picked to import (an Obsidian folder, a Notion
// export zip) and creating its notes in a vault. What the files become is
// @markbase/shared/docs/import-notes; this is the browser half.

import { api, ApiError } from "@markbase/shared/api-client";
import { importedNotes, type ImportedNote, type ImportSource, type PickedFile } from "@markbase/shared/docs/import-notes";
import { LIMIT_STATUS } from "@markbase/shared/limits";
import { unzipSync } from "fflate";

const MARKDOWN = /\.md$/i;
const ZIP = /\.zip$/i;

/** The markdown files of a folder picked with `webkitdirectory`, by their path in it. */
export async function readPickedFolder(files: File[]): Promise<PickedFile[]> {
  const notes = files.filter((f) => MARKDOWN.test(f.name));
  return Promise.all(notes.map(async (f) => ({ path: f.webkitRelativePath || f.name, text: await f.text() })));
}

/**
 * The markdown files in a zip. A large Notion export is a zip of zips
 * ("Part-1.zip", …), so a zip inside is opened too.
 */
export function readZip(bytes: Uint8Array): PickedFile[] {
  const entries = unzipSync(bytes, { filter: (f) => MARKDOWN.test(f.name) || ZIP.test(f.name) });
  const decoder = new TextDecoder();
  return Object.entries(entries).flatMap(([path, data]) =>
    ZIP.test(path) ? readZip(data) : [{ path, text: decoder.decode(data) }]
  );
}

/** The notes in what was picked, ready to create. */
export async function notesFromPick(files: File[], source: ImportSource): Promise<ImportedNote[]> {
  if (source === "notion") {
    const picked = (await Promise.all(files.filter((f) => ZIP.test(f.name)).map(async (f) => readZip(new Uint8Array(await f.arrayBuffer()))))).flat();
    return importedNotes(picked, "notion");
  }
  return importedNotes(await readPickedFolder(files), "obsidian");
}

/** How many notes made it, of how many. */
export interface ImportResult {
  created: number;
  total: number;
  /** Why the first of the others didn't, when the server said. */
  reason?: string;
}

/** Create each note in the vault, a few at a time, saying how far it has got. */
export async function createNotes(
  vaultId: string,
  notes: ImportedNote[],
  onProgress: (done: number) => void
): Promise<ImportResult> {
  let next = 0;
  let done = 0;
  let created = 0;
  let reason: string | undefined;
  const worker = async (): Promise<void> => {
    while (next < notes.length) {
      const note = notes[next++];
      try {
        await api.json("/api/v1/docs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: note.title, content: note.content, path: note.path, vault_id: vaultId }),
        });
        created++;
      } catch (e) {
        // Counted as not made; the rest carry on, unless none of them can be.
        if (e instanceof ApiError) {
          reason ??= e.message;
          if (e.status === LIMIT_STATUS.documents) next = notes.length;
        }
      }
      onProgress(++done);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, notes.length) }, worker));
  return { created, total: notes.length, ...(reason && { reason }) };
}
