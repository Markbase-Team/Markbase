import { Extension, InputRule, textblockTypeInputRule, wrappingInputRule, type Range } from "@tiptap/core";
import { Slice, Fragment, type Mark, type Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { ReplaceAroundStep } from "@tiptap/pm/transform";
import { inlineTokens } from "@markbase/shared/docs";
import { AS_WRITTEN } from "@markbase/shared/docs/inline-nesting";
import { joinAdjacentLists } from "@markbase/shared/docs/join-adjacent-lists";

// Markdown typed into the editor becomes what it means as its last character is
// typed: `**bold**`, `[link](url)`, `- [ ] `.
//
// TipTap's own rules match each kind with a pattern that wants a space before it
// and plain words inside it, so `(**a**)`, `你好**世界**`, `***a***` and every link
// stayed as typed until the document was opened again. Here the document's own
// parser decides, so typing shows what opening the saved file would.

/** The extensions whose own input rules stay on; `TypedMarkdown` replaces the others'. */
export const INPUT_RULES = ["heading", "blockquote", "bulletList", "horizontalRule", "typedMarkdown"];

// ---- Inside a line ---------------------------------------------------------

/** What a run of each delimiter means: the marks, and the tokens the parser opens for them. */
const DELIMITERS: Record<string, { marks: string[]; tokens: string[] }> = {
  "*": { marks: ["italic"], tokens: ["em"] },
  "**": { marks: ["bold"], tokens: ["strong"] },
  "***": { marks: ["bold", "italic"], tokens: ["em", "strong"] },
  _: { marks: ["italic"], tokens: ["em"] },
  __: { marks: ["bold"], tokens: ["strong"] },
  ___: { marks: ["bold", "italic"], tokens: ["em", "strong"] },
  "~~": { marks: ["strike"], tokens: ["s"] },
  "==": { marks: ["highlight"], tokens: ["mark"] },
};

type Typed =
  /** The words from `from` to `to` get the marks; what is typed around them, from `start`, goes. */
  | { kind: "marks"; start: number; from: number; to: number; marks: Array<{ type: string; attrs?: Record<string, unknown> }> }
  | { kind: "image"; start: number; attrs: Record<string, unknown> };

interface Run {
  at: number;
  length: number;
}

function runsOf(char: string, line: string): Run[] {
  const runs: Run[] = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== char) continue;
    const at = i;
    while (line[i + 1] === char) i++;
    runs.push({ at, length: i + 1 - at });
  }
  return runs;
}

/** Is there a backtick still waiting for its pair? What follows it may be code, so nothing in it is formatted yet. */
function inOpenCode(line: string): boolean {
  const runs = runsOf("`", line);
  for (let i = 0; i < runs.length; i++) {
    const end = runs.findIndex((r, j) => j > i && r.length === runs[i].length);
    if (end !== -1) i = end;
    else if (/^\S/.test(line.slice(runs[i].at + runs[i].length))) return true;
  }
  return false;
}

/** The tokens of `line` from `start`, read with the character before it, or null when that character changes them. */
function tokensFrom(line: string, start: number) {
  const before = /\S$/u.exec(line.slice(0, start))?.[0] ?? "";
  const tokens = inlineTokens(before + line.slice(start)).filter((t) => t.type !== "text" || t.content);
  if (!before) return tokens;
  return tokens[0]?.type === "text" && tokens[0].content === before ? tokens.slice(1) : null;
}

/** Are these tokens one thing, opened by the first `kinds` and closed by the last? */
function isWhole(tokens: ReturnType<typeof tokensFrom>, kinds: string[]): tokens is NonNullable<typeof tokens> {
  if (!tokens || tokens.length <= kinds.length * 2) return false;
  const opened = tokens.slice(0, kinds.length).map((t) => t.type);
  if (!kinds.every((kind) => opened.includes(`${kind}_open`))) return false;
  let depth = 0;
  return tokens.every((t, i) => (depth += t.nesting) > 0 || i === tokens.length - 1);
}

function typedCode(line: string): Typed | null {
  const runs = runsOf("`", line);
  const close = runs.pop()!;
  const open = runs.reverse().find((r) => r.length >= close.length);
  // A longer run is still waiting: ``a`b`` is one piece of code.
  if (!open || open.length > close.length || inOpenCode(line.slice(0, open.at))) return null;
  const tokens = tokensFrom(line, open.at);
  if (tokens?.length !== 1 || tokens[0].type !== "code_inline" || !tokens[0].content.trim()) return null;
  // `` ` a ` `` is the code "a": a space at both ends is not part of it.
  const from = open.at + open.length;
  const pad = close.at - from - tokens[0].content.length === 2 ? 1 : 0;
  return { kind: "marks", start: open.at, from: from + pad, to: close.at - pad, marks: [{ type: "code" }] };
}

function typedDelimiter(line: string): Typed | null {
  const runs = runsOf(line.at(-1)!, line);
  const close = runs.pop()!;
  const delimiter = DELIMITERS[line.slice(close.at)];
  if (!delimiter || inOpenCode(line)) return null;
  // `[a](https://e.com/_b_`: an address being typed, not words.
  if (/\]\([^)\s]*$/.test(line)) return null;
  for (const open of runs.reverse()) {
    const from = open.at + open.length;
    if (open.length < close.length || !/\S/.test(line[from] ?? "")) continue;
    // `**a*` is on its way to `**a**`.
    if (open.length > close.length) return null;
    if (isWhole(tokensFrom(line, open.at), delimiter.tokens)) {
      return { kind: "marks", start: open.at, from, to: close.at, marks: delimiter.marks.map((type) => ({ type })) };
    }
  }
  return null;
}

function typedLink(line: string): Typed | null {
  if (inOpenCode(line)) return null;
  for (let open = line.lastIndexOf("["); open !== -1; open = open === 0 ? -1 : line.lastIndexOf("[", open - 1)) {
    if (line[open - 1] === "!") {
      const image = tokensFrom(line, open - 1);
      if (image?.length === 1 && image[0].type === "image" && image[0].attrGet("src")) {
        const attrs = { src: image[0].attrGet("src"), alt: image[0].content || null, title: image[0].attrGet("title") || null };
        return { kind: "image", start: open - 1, attrs };
      }
    }
    const tokens = tokensFrom(line, open);
    if (!isWhole(tokens, ["link"])) continue;
    const href = tokens[0].attrGet("href");
    // The words end at the first `](` that closes them; one inside them does not.
    let to = line.indexOf("](", open);
    while (to !== -1 && !isWhole(tokensFrom(`${line.slice(0, to)}](x)`, open), ["link"])) to = line.indexOf("](", to + 1);
    if (!href || to === -1 || !line.slice(open + 1, to).trim()) return null;
    const attrs = { href, title: tokens[0].attrGet("title") || null };
    return { kind: "marks", start: open, from: open + 1, to, marks: [{ type: "link", attrs }] };
  }
  return null;
}

function typedUnderline(line: string): Typed | null {
  if (!/<\/u>$/i.test(line) || inOpenCode(line)) return null;
  const start = line.toLowerCase().lastIndexOf("<u>");
  if (start === -1 || !isWhole(tokensFrom(line, start), ["u"])) return null;
  return { kind: "marks", start, from: start + 3, to: line.length - 4, marks: [{ type: "underline" }] };
}

/** What the last character of `line` completes, if anything. Offsets are into `line`. */
export function typedMarkdown(line: string): Typed | null {
  const last = line.at(-1);
  if (last === "`") return typedCode(line);
  if (last === ")") return typedLink(line);
  if (last === ">") return typedUnderline(line);
  return last && "*_~=".includes(last) ? typedDelimiter(line) : null;
}

/**
 * The words of a block up to `end`, one character for each position. Whatever is
 * not plain text (code, an image, a `\*` read from the file) is a letter, since
 * no delimiter is in it.
 */
function lineBefore(block: PMNode, end: number): string {
  let line = "";
  block.forEach((node, offset) => {
    if (offset >= end) return;
    const plain = node.isText && !node.marks.some((m) => m.type.name === "code" || m.type.name === AS_WRITTEN);
    line += plain ? node.text : (node.text ?? "x").replace(/\S/g, "x").padEnd(node.nodeSize, "x");
  });
  return line.slice(0, end);
}

/** The rule for everything typed inside a line. */
const inlineRule = new InputRule({
  // The match is the character typed; the line is read from the document, where
  // an image or a mention is one position and not the words it shows.
  find: (text) => (/[`*_~=)>]$/.test(text) ? { index: text.length - 1, text: text.slice(-1) } : null),
  handler: ({ state, range, match }) => {
    if (range.from > range.to) return null;
    const $from = state.doc.resolve(range.from);
    const typed = typedMarkdown(lineBefore($from.parent, $from.parentOffset) + match[0]);
    if (!typed) return null;
    const at = (offset: number): number => $from.start() + offset;
    const { tr, schema } = state;
    // What comes next is in the marks around this, not in the ones it ends.
    const around: readonly Mark[] = state.doc.nodeAt(at(typed.start))?.marks ?? [];
    if (typed.kind === "image") {
      tr.replaceWith(at(typed.start), range.to, schema.nodes.image.create(typed.attrs, null, around));
    } else {
      for (const { type, attrs } of typed.marks) tr.addMark(at(typed.from), at(typed.to), schema.marks[type].create(attrs));
      tr.delete(at(typed.to), range.to).delete(at(typed.start), at(typed.from));
    }
    tr.setStoredMarks(around);
  },
});

// ---- At the start of a line ------------------------------------------------

/**
 * Turn the list item whose first line starts with `marker` into an item of the
 * other kind of list, and only that item. Markdown writes both with `-`, so `- `
 * makes a bullet before the `[ ]` that says it is a to-do has been typed.
 * False, with nothing changed, when the marker is not at the start of such an item.
 */
function switchItem(tr: Transaction, marker: Range, to: "taskList" | "bulletList", attrs?: Record<string, unknown>): boolean {
  const [fromList, toItem] = to === "taskList" ? ["bulletList", "taskItem"] : ["taskList", "listItem"];
  const $marker = tr.doc.resolve(marker.from);
  const depth = $marker.depth - 1;
  if (depth < 1 || $marker.node(depth - 1).type.name !== fromList || $marker.index(depth) !== 0) return false;
  tr.delete(marker.from, marker.to);

  const $pos = tr.doc.resolve(marker.from);
  const index = $pos.index(depth - 1);
  let [start, end] = [$pos.before(depth), $pos.after(depth)];
  if (index < $pos.node(depth - 1).childCount - 1) tr.split(end);
  if (index > 0) {
    tr.split(start);
    // The end of the list before it, and the start of its own.
    start += 2;
    end += 2;
  }
  const { nodes } = tr.doc.type.schema;
  const wrapper = nodes[to].create(null, nodes[toItem].create(attrs));
  // The edges of the list and of the item change; what the item holds stays in place.
  tr.step(new ReplaceAroundStep(start - 1, end + 1, start + 1, end - 1, new Slice(Fragment.from(wrapper), 0, 0), 2, true));
  joinAdjacentLists(tr);
  return true;
}

export const TypedMarkdown = Extension.create({
  name: "typedMarkdown",
  addInputRules() {
    const { nodes } = this.editor.schema;
    const checked = (match: RegExpMatchArray) => ({ checked: match[1]?.toLowerCase() === "x" });
    const TODO = /^\s*\[([ xX]?)\]\s$/;
    const todo = wrappingInputRule({ find: TODO, type: nodes.taskItem, getAttributes: checked });
    return [
      inlineRule,
      new InputRule({
        find: TODO,
        handler: (props) => {
          if (!switchItem(props.state.tr, props.range, "taskList", checked(props.match))) return todo.handler(props);
        },
      }),
      new InputRule({
        find: /^\s*[-+*]\s$/,
        handler: ({ state, range }) => {
          if (!switchItem(state.tr, range, "bulletList")) return null;
        },
      }),
      wrappingInputRule({
        find: /^(\d+)[.)]\s$/,
        type: nodes.orderedList,
        getAttributes: (match) => ({ start: Number(match[1]) }),
        joinPredicate: (match, node) => node.childCount + Number(node.attrs.start) === Number(match[1]),
      }),
      // Any language: `c++`, `py3` and `TypeScript` too.
      textblockTypeInputRule({
        find: /^(?:```|~~~)([^\s`]*)[\s\n]$/,
        type: nodes.codeBlock,
        getAttributes: (match) => ({ language: match[1] || null }),
      }),
    ];
  },
});
