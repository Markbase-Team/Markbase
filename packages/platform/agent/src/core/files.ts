import { readWake } from "marknet/prompts";
import type { ChatBlock } from "../sessions/types";
import { CHAT_AGENTS, CHAT_AGENT_NAMES } from "./agents";
import { asTyped, FILES_MARK, withoutContext } from "./turns";

// Files a person gives an agent with a message. Safe to import from a page.
//
// No model takes every file as it is: Claude and Codex are shown pictures,
// Claude reads a short PDF, and none of them can play a video. So a file goes
// in up to three ways: what can be looked at (Look), the file itself on disk,
// for an agent that can open files, and a note in front of the message which
// says what is what. The note is also how a past conversation is read back
// with its files: the transcript is the agent's own, and keeps only the text.

export const FILE_KINDS = ["image", "pdf", "video", "file"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** The kinds of picture every agent here takes. */
export const PICTURE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
export type PictureType = (typeof PICTURE_TYPES)[number];

/** Something a model is shown beside the text. */
export interface Look {
  mediaType: PictureType | "application/pdf";
  /** Base64. */
  data: string;
  /** The same on disk, for an agent that takes a path. */
  path?: string;
}

/** A file, as the note tells the agent about it. */
export interface FileFacts {
  name: string;
  kind: FileKind;
  /** Where it is, from the vault's folder. */
  path?: string;
  /** Of a PDF; absent when it could not be opened. */
  pages?: number;
  /** Where a PDF's text is. */
  textPath?: string;
  /** Of a video. */
  seconds?: number;
  /** The moments its stills are from, in seconds. */
  stills?: number[];
  /** Pictures of it that go with the message: one of an image, the stills of a video. */
  pictures: number;
}

/** A name as the note can hold it, on one line and between backticks. A Mac puts a narrow space of its own in a screenshot's name, which agents retype as a plain one. */
export const plainName = (name: string): string => name.replace(/[`\s\p{Cc}]+/gu, " ").trim() || "file";

/** 0:07, 12:30. */
export function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** What is said in front of a message that comes with files. One paragraph: a blank line ends it. */
export function filesNote(files: readonly FileFacts[]): string {
  if (files.length === 0) return "";
  let shown = 0;
  const lines = files.map((f) => {
    const from = shown + 1;
    shown += f.pictures;
    const which = f.pictures === 0 ? "" : f.pictures === 1 ? `picture ${from}` : `pictures ${from} to ${shown}`;
    const facts: string[] = [];
    if (f.path) facts.push(`It is at \`${f.path}\`.`);
    if (f.kind === "image") facts.push(which ? `It comes with this message as ${which}.` : "It could not be shown here.");
    if (f.kind === "pdf" && f.pages) facts.push(`It has ${f.pages} ${f.pages === 1 ? "page" : "pages"}.`);
    if (f.textPath) facts.push(`Its text is at \`${f.textPath}\`.`);
    if (f.kind === "video") {
      if (f.seconds) facts.push(`It is ${clock(f.seconds)} long.`);
      facts.push(
        which
          ? `You see stills of it, not the video: ${which}, from ${(f.stills ?? []).map(clock).join(", ")}. You cannot hear it. When the answer depends on its sound or on what happens between the stills, say so.`
          : "No stills could be taken from it, so you have not seen it. Say so."
      );
    }
    return `- \`${plainName(f.name)}\` (${f.kind}) ${facts.join(" ")}`.trimEnd();
  });
  const keep = files.some((f) => f.path) ? "\nThese are copies the person does not see. To put one in a document, copy it into the `assets` folder of the vault and write `![](assets/name.png)`." : "";
  return `${FILES_MARK} The person attached:\n${lines.join("\n")}${keep}\n\n`;
}

/** A message to the agent as the panel shows it: its files, then what the person typed; or what another agent said. */
export function askedBlocks(message: string): ChatBlock[] {
  const wake = readWake(message);
  if (wake) {
    const failed = CHAT_AGENTS.find((a) => CHAT_AGENT_NAMES[a] === wake.failed);
    return [{ kind: "wake", headline: wake.headline, text: wake.body, ...(failed && { failed }) }];
  }
  const said = withoutContext(message);
  const text = asTyped(message);
  const note = said.startsWith(FILES_MARK) ? said.slice(0, said.length - text.length) : "";
  const files = [...note.matchAll(/^- `([^`]+)` \((image|pdf|video|file)\)/gm)].map(([, name, file]): ChatBlock => ({ kind: "file", name, file: file as FileKind }));
  return [...files, ...(text.trim() || files.length === 0 ? [{ kind: "text" as const, text }] : [])];
}
