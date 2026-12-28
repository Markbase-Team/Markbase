// Where the name on an agent's cursor goes: somewhere it covers no words.
// Over the cursor when nothing is written there; in a list, or under a full
// line, beside it, where the agent has not written yet; else under it, or at
// the end of its line. With no room anywhere the name is left out: the cursor
// keeps its color, and the bar over the page has the name.

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type TagSpot = "above" | "beside" | "below" | "edge";

const SPOTS: readonly TagSpot[] = ["above", "beside", "below", "edge"];
/** A line's box is taller than its letters: this much of it can be covered. */
const SLACK = 3;
/** Between the cursor and a name beside it. */
const GAP = 6;

const meets = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top + SLACK < b.bottom && b.top + SLACK < a.bottom;

/**
 * The first spot that covers no words, and the tag's top left corner there.
 * The spot it has (`was`) comes first, so that it does not hop about while the
 * agent types; the end of the line, far from the cursor, only while it has to
 * be. Null: every spot covers some.
 */
export function tagSpot(caret: Box, tag: { width: number; height: number }, page: { left: number; right: number }, words: readonly Box[], was?: TagSpot): { spot: TagSpot; left: number; top: number } | null {
  // Near the right edge (a phone), the name moves left to stay on the page.
  const inside = Math.max(Math.min(caret.left, page.right - tag.width), page.left);
  const middle = (caret.top + caret.bottom - tag.height) / 2;
  const at: Record<TagSpot, { left: number; top: number }> = {
    above: { left: inside, top: caret.top - tag.height },
    beside: { left: caret.right + GAP, top: middle },
    below: { left: inside, top: caret.bottom },
    edge: { left: page.right - tag.width, top: middle },
  };
  for (const spot of was && was !== "edge" ? [was, ...SPOTS.filter((s) => s !== was)] : SPOTS) {
    const { left, top } = at[spot];
    const box = { left, top, right: left + tag.width, bottom: top + tag.height };
    // Beside the cursor, never over it.
    if (box.right > page.right || (spot === "edge" && box.left < caret.right)) continue;
    if (!words.some((w) => meets(box, w))) return { spot, left, top };
  }
  return null;
}
