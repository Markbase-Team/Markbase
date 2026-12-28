import { diffArrays, diffWords } from "diff";

// Semantic (word-level) diff of the markdown before vs after a save. Used to
// summarize a revision as "+N -M words" instead of counting keystrokes, and to
// render an inline diff. Word granularity keeps it meaningful to a human.

export type DiffSegment = {
  value: string;
  added?: boolean;
  removed?: boolean;
};

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** Words added and removed between two markdown strings. */
export function diffCounts(
  before: string,
  after: string
): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const part of diffWords(before, after)) {
    if (part.added) added += countWords(part.value);
    else if (part.removed) removed += countWords(part.value);
  }
  return { added, removed };
}

/** The full word-diff as ordered segments, for inline rendering. */
export function diffSegments(before: string, after: string): DiffSegment[] {
  return diffWords(before, after).map((p) => ({
    value: p.value,
    added: p.added,
    removed: p.removed,
  }));
}

/**
 * A diff by whole words, split on whitespace only: "/v1/pay" to
 * "/v2/checkout" is one word swapped, not three pieces of punctuation and two
 * fragments. For marking a change inside a line, where a reader reads words.
 */
export function diffTokens(before: string, after: string): DiffSegment[] {
  // Each word keeps the space after it, so two different sentences never line up on their spaces.
  const tokens = (text: string) => text.match(/^\s+|\S+\s*/g) ?? [];
  // Equal words are equal whatever space follows them; the text kept is the new side's, so offsets into it hold.
  return diffArrays(tokens(before), tokens(after), { comparator: (a, b) => a.trimEnd() === b.trimEnd() }).map((p) => ({
    value: p.value.join(""),
    added: p.added,
    removed: p.removed,
  }));
}

/** A line with more of its old words gone than this is shown as rewritten: the old one whole, then the new one. */
const INLINE_LIMIT = 0.6;

/** Whether most of the old words are gone: rewritten, not reworded. An emptied line is not: the text shows what was there. */
export function isRewritten(was: string, now: string, segments: readonly DiffSegment[]): boolean {
  const gone = segments.filter((s) => s.removed).reduce((n, s) => n + s.value.length, 0);
  return now !== "" && was.length > 0 && gone / was.length > INLINE_LIMIT;
}
