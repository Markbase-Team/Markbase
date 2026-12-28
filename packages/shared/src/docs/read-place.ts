import { diffLines, diffWordsWithSpace } from "diff";
import type * as Y from "yjs";
import { getMarkdown } from "./crdt";
import { unrecordedEdits } from "./typists";
import { archivedCount, contentsOf, keyframeOf, storedVersions, versionCreditText } from "./versions";

// Where the words an agent quotes are now, given when it last read the document.
//
// An agent names a passage by its words and means the ones it read. Between
// its read and its edit someone may have changed that line, while the same
// words also stand further down: looked up in the text as it is now, "Monday"
// would be found in a sentence the agent never meant. So the first place the
// words had in the text it read is followed through every version since.

/** Someone changed the quoted words after they were read. */
export class PassageChangedError extends Error {
  constructor(quote: string, readonly by: string | null) {
    // "Anchor not found" is what the edits route answers 422 to.
    super(
      `Anchor not found: ${JSON.stringify(quote)} is no longer where you read it. ${by ?? "Someone"} changed that line after you read it. ` +
        "Nothing was edited. Read the document again with docs_readDoc before you edit this line. If you mean the same words somewhere else, quote more of the text around them.",
    );
    this.name = "PassageChangedError";
  }
}

export interface LastRead {
  /** When the reader last read the document (ms). */
  at: number;
  /** The reader as versions credit it ("Jessie's Claude"): it knows what it changed itself. */
  by: string | null;
}

/** Where `length` characters at `from` in `before` are in `after`; null when any of them changed. */
export function followPassage(before: string, after: string, from: number, length: number): number | null {
  const to = from + length;
  // The lines the passage is in, on both sides, with what replaced them.
  let was = 0;
  let now = 0;
  let span: { was: number; now: number; before: string; after: string } | null = null;
  let replaced = false;
  for (const part of diffLines(before, after)) {
    const size = part.value.length;
    // What a line was replaced by comes right after it.
    const holds: boolean = part.added ? replaced || (was > from && was < to) : was < to && was + size > from;
    replaced = holds && part.removed === true;
    if (holds) {
      span ??= { was, now, before: "", after: "" };
      if (!part.added) span.before += part.value;
      if (!part.removed) span.after += part.value;
    }
    if (!part.added) was += size;
    if (!part.removed) now += size;
  }
  if (!span) return null;
  was = span.was;
  now = span.now;
  for (const part of diffWordsWithSpace(span.before, span.after)) {
    const size = part.value.length;
    if (!part.added && !part.removed && from >= was && to <= was + size) return now + from - was;
    if (!part.added) was += size;
    if (!part.removed) now += size;
  }
  return null;
}

/**
 * The offset in the document's markdown of the words `quote` had when `read`
 * happened, or null when they were not in the markdown then or since. Throws
 * PassageChangedError when someone other than the reader changed them. A read
 * older than the versions the CRDT holds is followed from the oldest it holds.
 */
export function placeSinceRead(doc: Y.Doc, quote: string, read: LastRead): number | null {
  if (!quote) return null;
  const entries = storedVersions(doc);
  if (entries.length === 0) return null;
  const base = Math.max(entries.findLastIndex((e) => e.at <= read.at), 0);
  // Every index that is a multiple of KEYFRAME_EVERY is stored whole, and so is the oldest held.
  const held = archivedCount(doc);
  const start = Math.max(keyframeOf(held + base) - held, 0);
  const texts = contentsOf(entries.slice(start));

  const steps = entries.slice(base + 1).map((e, i) => ({ by: versionCreditText(e), text: texts[base - start + 1 + i] }));
  if (texts.at(-1) !== getMarkdown(doc)) for (const { author, text } of unrecordedEdits(doc)) steps.push({ by: author, text });

  const find = (text: string): number | null => {
    const at = text.indexOf(quote);
    return at < 0 ? null : at;
  };
  let before = texts[base - start];
  let place = find(before);
  for (const { by, text } of steps) {
    if (text === before) continue;
    if (place === null) place = find(text);
    else {
      place = followPassage(before, text, place, quote.length);
      if (place === null) {
        if (by === null || by !== read.by) throw new PassageChangedError(quote, by);
        // Its own edit: the next place the words stand is the one it means now.
        place = find(text);
      }
    }
    before = text;
  }
  return place;
}
