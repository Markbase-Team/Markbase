import { Fragment, type Mark, type Node } from "@tiptap/pm/model";

// A line of the editor, put in the shape markdown can write.
//
// The editor lets marks overlap and start or end on a space. Markdown nests
// them, and `**bold **` is not bold. prosemirror-markdown writes the marks in
// the order the schema lists them, so `***a** b*` came back as `***a**** b*`,
// with a star showing. Here the mark that lasts longest goes outside, and the
// space at either end of one is left out of it.

/** Marks written with delimiters, which cannot have a space just inside them. */
const DELIMITED = new Set(["bold", "italic", "strike", "highlight"]);

/** Written with tags, which open and close anywhere. */
const isTag = (mark: Mark): boolean => mark.type.name === "underline";

/** The mark that keeps how the author wrote a character: see `AsWritten`. */
export const AS_WRITTEN = "asWritten";

/** A line that begins like this is a heading, a list, a quote…, not more of its paragraph. */
const STARTS_BLOCK = /^\s*(#{1,6}(\s|$)|>|[-+*](\s|$)|\d{1,9}[.)](\s|$)|```|~~~|=+\s*$|-+\s*$|([-*_])(\s*\5){2,}\s*$)/;

interface Piece {
  node: Node;
  marks: Mark[];
  blank: boolean;
}

const has = (piece: Piece | undefined, mark: Mark): boolean => !!piece && mark.isInSet(piece.marks);

/** The pieces of a line, a text's leading and trailing spaces apart from its words. */
function piecesOf(parent: Node): Piece[] {
  const out: Piece[] = [];
  parent.forEach((node, offset) => {
    const written = node.marks.find((m) => m.type.name === AS_WRITTEN);
    const marks = node.marks.filter((m) => m !== written);
    if (!node.isText || !node.text) {
      out.push({ node, marks, blank: node.type.name === "hardBreak" });
    } else if (marks.some((m) => m.type.name === "code")) {
      out.push({ node, marks, blank: false });
    } else if (written) {
      const source = writtenSource(parent, node, written, offset);
      out.push({ node: parent.type.schema.text(source), marks, blank: !node.text.trim() });
    } else {
      const [, lead, words, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(node.text)!;
      for (const text of [lead, words, trail]) {
        if (text) out.push({ node: parent.type.schema.text(text), marks: [...marks], blank: text !== words });
      }
    }
  });
  return out;
}

/** What the author typed for these characters: `\*`, `&nbsp;`, or a line break where a space shows. */
function writtenSource(parent: Node, node: Node, written: Mark, offset: number): string {
  const { text, source } = written.attrs as { text: string; source: string };
  if (source !== "\n") return node.text!.split(text).join(source);
  // A line break stays one only while words still surround it and the ones after
  // it do not turn the new line into something else.
  const object = "\ufffc";
  const before = parent.textBetween(0, offset, undefined, object);
  const after = parent.textBetween(offset + node.nodeSize, parent.content.size, undefined, object);
  const breaks = /\S$/.test(before) && /^\S/.test(after) && !STARTS_BLOCK.test(after);
  return breaks && node.text === text ? source : node.text!;
}

/** The same line with its marks nested, and no space just inside a delimiter. */
export function nestInline(parent: Node): Node {
  let marked = false;
  parent.forEach((child) => void (marked ||= child.marks.length > 0));
  if (!marked) return parent;
  const pieces = piecesOf(parent);
  const trim = (i: number, neighbour: Piece | undefined): void => {
    if (!pieces[i].blank) return;
    pieces[i].marks = pieces[i].marks.filter((m) => !DELIMITED.has(m.type.name) || has(neighbour, m));
  };
  for (let i = 0; i < pieces.length; i++) trim(i, pieces[i - 1]);
  for (let i = pieces.length - 1; i >= 0; i--) trim(i, pieces[i + 1]);

  /** How many pieces from `i` on carry the mark without a gap. */
  const lasts = (mark: Mark, i: number): number => {
    let end = i;
    while (has(pieces[end], mark)) end++;
    return end - i;
  };

  let open: Mark[] = [];
  const nodes = pieces.map((piece, i) => {
    const code = piece.marks.filter((m) => m.type.name === "code");
    const wanted = piece.marks.filter((m) => m.type.name !== "code");
    const closes = open.findIndex((m) => !m.isInSet(wanted));
    const kept = closes === -1 ? open : open.slice(0, closes);
    const opens = wanted
      // Closed because the one around it ended: it opens again at the next word.
      .filter((m) => !m.isInSet(kept) && !(piece.blank && DELIMITED.has(m.type.name)))
      // Of two that last as long, the underline: `x**<u>a</u>**` is not bold, `x<u>**a**</u>` is.
      .sort((a, b) => lasts(b, i) - lasts(a, i) || Number(isTag(b)) - Number(isTag(a)));
    open = [...kept, ...opens];
    return piece.node.mark([...open, ...code]);
  });
  return parent.copy(Fragment.fromArray(nodes));
}

/** The node as a reader sees it: two texts that differ only in how they were typed are the same. */
export function asSeen(node: Node): Node {
  if (node.isText) return node.mark(node.marks.filter((m) => m.type.name !== AS_WRITTEN));
  if (node.childCount === 0) return node;
  const children: Node[] = [];
  node.forEach((child) => children.push(asSeen(child)));
  return node.copy(Fragment.fromArray(children));
}
