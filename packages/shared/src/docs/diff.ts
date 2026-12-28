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

const isSame = (s: DiffSegment): boolean => !s.added && !s.removed;

/**
 * diffTokens as a person reads it. One word that two different sentences
 * happen to share ("not decided yet." and "400 euros … do not count.") is no
 * reason to cut the old one in two and strike its rest in the middle of the
 * new one: it goes with the changes around it, when they took words out and
 * are longer by far on either side. Only for showing: the word is struck and
 * written again, though it never went.
 */
export function diffToRead(before: string, after: string): DiffSegment[] {
  const parts = diffTokens(before, after);
  const out: DiffSegment[] = [];
  let removed = "";
  let added = "";
  const flush = (): void => {
    if (removed) out.push({ value: removed, added: false, removed: true });
    if (added) out.push({ value: added, added: true, removed: false });
    removed = added = "";
  };
  /** The changes between `parts[at]` and the next kept words, one way or the other. */
  const beside = (at: number, step: 1 | -1): DiffSegment[] => {
    const found: DiffSegment[] = [];
    for (let k = at + step; parts[k] && !isSame(parts[k]); k += step) found.push(parts[k]);
    return found;
  };
  const longest = (changes: readonly DiffSegment[]): number => Math.max(0, ...changes.map((c) => c.value.length));
  parts.forEach((p, i) => {
    if (p.removed) removed += p.value;
    else if (p.added) added += p.value;
    else {
      const [left, right] = [beside(i, -1), beside(i, 1)];
      const oneWord = /^\s*\S+\s*$/.test(p.value);
      const cuts = [...left, ...right].some((c) => c.removed);
      if (oneWord && cuts && Math.min(longest(left), longest(right)) >= p.value.length * 2) {
        removed += p.value;
        added += p.value;
        return;
      }
      flush();
      out.push(p);
    }
  });
  flush();
  return out;
}

/** A line with more of its old words gone than this is shown as rewritten: the old one whole, then the new one. */
const INLINE_LIMIT = 0.6;

/** Whether most of the old words are gone: rewritten, not reworded. An emptied line is not: the text shows what was there. */
export function isRewritten(was: string, now: string, segments: readonly DiffSegment[]): boolean {
  const gone = segments.filter((s) => s.removed).reduce((n, s) => n + s.value.length, 0);
  return now !== "" && was.length > 0 && gone / was.length > INLINE_LIMIT;
}
