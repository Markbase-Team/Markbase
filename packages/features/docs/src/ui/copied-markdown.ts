import type { Fragment, Node, Slice } from "@tiptap/pm/model";
import { docJsonToMarkdown, type DocJSON } from "@markbase/shared/docs";

/**
 * What was copied, as markdown. Through JSON, because the editor builds a schema
 * of its own: its nodes are refused by a document made with the shared one.
 *
 * Part of one line is only its words: a word out of a bullet is not a bullet,
 * and a piece of a code block is not a fenced block.
 */
export function copiedMarkdown(slice: Slice): string {
  let line: Fragment | null = slice.content;
  for (let open = 0; line && open < Math.min(slice.openStart, slice.openEnd); open++) {
    const node: Node | null = line.childCount === 1 ? line.firstChild : null;
    if (node?.type.spec.code) return node.textContent;
    line = node && node.content;
  }
  // A selected image, or part of a line, has no block around it.
  const inline = line?.firstChild?.isInline ? line : null;
  const content = inline ? [{ type: "paragraph", content: inline.toJSON() }] : slice.content.toJSON();
  return docJsonToMarkdown({ type: "doc", content } as DocJSON).trim();
}
