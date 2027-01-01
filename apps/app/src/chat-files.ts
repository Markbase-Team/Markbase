import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { filesNote, plainName, type FileFacts, type Look } from "@markbase/agent";
import type { AgentFile } from "@markbase/docs/ui/ports";

// The files a person drops on the agent panel, put where the agent can open
// them. They are copied into the vault's hidden `.chat` folder, beside the
// index of its conversations: the vault's sync leaves dotfolders alone, the
// agent works in this folder, and the copy is still there when the
// conversation is opened again, wherever the file has gone since.

/** An AgentFile as it crosses from the page: where it is on disk, or its bytes when it is on none (a pasted screenshot). */
export type ChatFile = Omit<AgentFile, "file" | "preview"> & ({ from: string } | { bytes: Uint8Array });

/** From the vault's folder. */
const FOLDER = ".chat/files";
/** A PDF this short is shown to Claude whole, page by page. Of a longer one it opens what it needs. */
const SHOWN_PAGES = 20;
const SHOWN_BYTES = 10 * 1024 * 1024;
const MOST_NAME = 120;

/** A name for the copy: one path segment, neither hidden nor too long for the disk. */
function safeName(name: string): string {
  const plain = plainName(name).replace(/[/\\:]+/g, " ").replace(/^[.\s]+/, "").trim() || "file";
  const end = extname(plain).slice(0, 12);
  return plain.slice(0, plain.length - extname(plain).length).slice(0, MOST_NAME) + end;
}

const PICTURE_END: Partial<Record<Look["mediaType"], string>> = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp" };

/** Copy them in: what to say in front of the message, and what to show with it. */
export async function keepChatFiles(dir: string, files: readonly ChatFile[]): Promise<{ note: string; looks: Look[] }> {
  const facts: FileFacts[] = [];
  const looks: Look[] = [];
  for (const file of files) {
    const folder = join(dir, FOLDER, randomUUID().slice(0, 8));
    await mkdir(folder, { recursive: true });
    // In full, as the agent is told it: Claude opens files by their full path, and guesses the start of a shorter one.
    const path = join(folder, safeName(file.name));
    // On a Mac's disk the copy is a clone, which takes no room of its own.
    if ("from" in file) await copyFile(file.from, path, constants.COPYFILE_FICLONE);
    else await writeFile(path, file.bytes);

    for (const [i, look] of file.looks.entries()) {
      const picture = join(folder, `shown-${i + 1}.${PICTURE_END[look.mediaType]}`);
      const bytes = Buffer.from(look.data, "base64");
      await writeFile(picture, bytes);
      looks.push({ ...look, path: picture });
    }
    const textPath = file.kind === "pdf" && file.text ? `${path}.txt` : undefined;
    if (textPath) await writeFile(textPath, file.text!);
    if (file.kind === "pdf" && file.pages && file.pages <= SHOWN_PAGES) {
      const bytes = "from" in file ? await readFile(path) : Buffer.from(file.bytes);
      if (bytes.length <= SHOWN_BYTES) looks.push({ mediaType: "application/pdf", data: bytes.toString("base64") });
    }
    const { name, kind, pages, seconds, stills } = file;
    facts.push({ name, kind, path, textPath, pages, seconds, stills, pictures: file.looks.length });
  }
  return { note: filesNote(facts), looks };
}
