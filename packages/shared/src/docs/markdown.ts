import { Node, Fragment, type Mark } from "@tiptap/pm/model";
import { load as yamlLoad, dump as yamlDump, CORE_SCHEMA } from "js-yaml";

// Front matter is read and written with YAML's core schema: no timestamp type,
// so `due: 2026-11-28` stays the text 2026-11-28 both ways. The default schema
// read it as a Date and wrote it back as 2026-11-28T00:00:00.000Z, which
// changed what people wrote and, west of UTC, the day it meant.
const YAML_OPTIONS = { schema: CORE_SCHEMA } as const;
import MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import markdownItMark from "markdown-it-mark";
import {
  MarkdownParser,
  MarkdownSerializer,
  defaultMarkdownSerializer,
  type MarkdownSerializerState,
} from "prosemirror-markdown";
import { docSchema } from "./schema";
import { MENTION_HREF_PREFIX } from "./extensions";
import { AS_WRITTEN, nestInline } from "./inline-nesting";
import { markbaseRules, TASK_RE } from "./markdown-rules";
import { WIKI_EMBED_TOKEN, wikiEmbedPlugin, type WikiEmbedMeta } from "./wiki-embed";
import type { DocJSON, JSONValue } from "./types";

// A leading YAML frontmatter block: --- ... --- at the very top.
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

// Markdown <-> ProseMirror for the TipTap schema, headless (markdown-it +
// prosemirror-markdown machinery), so it runs the same on the client and the
// server. Node/mark names are TipTap's (camelCase), and GFM (strikethrough,
// tables, task lists) is handled on top of CommonMark.

// ---- Serializer (doc -> markdown) ------------------------------------------

function backticksFor(node: Node, side: number): string {
  const ticks = /`+/g;
  let match: RegExpExecArray | null;
  let len = 0;
  if (node.isText && node.text) {
    while ((match = ticks.exec(node.text))) len = Math.max(len, match[0].length);
  }
  let result = len > 0 && side > 0 ? " `" : "`";
  for (let i = 0; i < len; i++) result += "`";
  if (len > 0 && side < 0) result += " ";
  return result;
}

/** What the serializer keeps while it writes, which its types leave out. */
interface WriterState {
  out: string;
  delim: string;
  closed: Node | null;
  inTightList: boolean;
  flushClose(size?: number): void;
}
const writer = (state: MarkdownSerializerState): WriterState => state as unknown as WriterState;

/** The lists written with `-`. */
const DASHED = new Set(["bulletList", "taskList"]);

/**
 * Does this list start right under a line of text? Not when its first item is
 * empty: `- ` there underlines the text, making it a heading, and `1. ` is more
 * of its text. Nor does a numbered list that starts at another number than 1.
 */
function interruptsParagraph(list: Node): boolean {
  if (list.type.name === "taskList") return true;
  const first = list.firstChild!;
  const empty = first.childCount === 1 && first.firstChild!.type.name === "paragraph" && first.firstChild!.childCount === 0;
  return !empty && (list.type.name === "bulletList" || (list.attrs.start ?? 1) === 1);
}

/**
 * A list, each item's lines indented by the width of its own marker.
 * `state.renderList` takes one width for all of them, so a list that reached 10
 * had its first nine numbers pushed right by a space.
 */
function renderList(state: MarkdownSerializerState, list: Node, marker: (index: number) => string): void {
  const w = writer(state);
  const before = w.closed?.type.name;
  if (before === list.type.name) w.flushClose(3);
  // Boxes and plain items of one list: see transformTaskLists.
  else if (before && DASHED.has(before) && DASHED.has(list.type.name)) w.flushClose(1);
  else if (w.inTightList) w.flushClose(before === "paragraph" && !interruptsParagraph(list) ? 2 : 1);
  const outer = w.inTightList;
  w.inTightList = true;
  list.forEach((item, _offset, i) => {
    if (i > 0) w.flushClose(1);
    const first = marker(i);
    state.wrapBlock(" ".repeat(first.length), first, list, () => state.render(item, list, i));
  });
  w.inTightList = outer;
}

/**
 * A list item without the empty paragraph it opens with, when more follows. The
 * schema wants a paragraph first, so the parser adds one to `- # Title`; written
 * out it is a blank line, and what comes after that is outside the list.
 */
function withoutEmptyStart(item: Node): Node {
  let from = 0;
  while (from < item.childCount - 1 && item.child(from).type.name === "paragraph" && item.child(from).childCount === 0) from++;
  if (from === 0) return item;
  const rest: Node[] = [];
  item.forEach((child, _offset, i) => {
    if (i >= from) rest.push(child);
  });
  return item.copy(Fragment.fromArray(rest));
}

/** A fence longer than any run of backticks in the code, so none of them closes it. */
function fenceFor(code: string, info: string): string {
  if (info.includes("`")) {
    const longest = Math.max(2, ...(code.match(/~+/g) ?? []).map((run) => run.length));
    return "~".repeat(longest + 1);
  }
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  return "`".repeat(longest + 1);
}

/** A heading is one line: a line break in it, of either kind, is a space. */
function onOneLine(heading: Node): Node {
  const children: Node[] = [];
  heading.forEach((child) => {
    const wraps = child.marks.some((m) => m.type.name === AS_WRITTEN && m.attrs.source === "\n");
    if (child.type.name === "hardBreak") children.push(docSchema.text(" ", child.marks));
    else children.push(wraps ? child.mark(child.marks.filter((m) => m.type.name !== AS_WRITTEN)) : child);
  });
  return heading.copy(Fragment.fromArray(children));
}

/** A table cell as markdown: one line, `<br>` for each break, and no `|` that would end it. */
function cellMarkdown(cell: Node): string {
  return serializer
    .serialize(cell, SERIALIZE_OPTIONS)
    .trim()
    .replace(/\\\n|\n+/g, "<br>")
    .replace(/\|/g, "\\|");
}

const COLUMN_RULE: Record<string, string> = { left: ":---", center: ":---:", right: "---:" };

/** The address in `[text](address)`: brackets only around spaces, `\(` only for a parenthesis without its pair. */
function linkAddress(href: string): string {
  if (/\s/.test(href)) return `<${href.replace(/\s*\n\s*/g, " ").replace(/[<>]/g, "\\$&")}>`;
  let depth = 0;
  for (const char of href) {
    if (char === "(") depth++;
    else if (char === ")" && --depth < 0) break;
  }
  return depth === 0 ? href : href.replace(/[()]/g, "\\$&");
}

const linkTitle = (title: unknown): string => (title ? ` "${String(title).replace(/"/g, '\\"')}"` : "");

/** Is this link its own address, written `<https://example.com>`? */
function isAutolink(mark: Mark, parent: Node, index: number): boolean {
  const text = parent.child(index).text;
  if (!text || mark.attrs.title || !AUTOLINK_RE.test(text)) return false;
  const alone = (i: number) => i < 0 || i >= parent.childCount || !mark.isInSet(parent.child(i).marks);
  if (!alone(index - 1) || !alone(index + 1) || parent.child(index).marks.some((m) => m.type.name === "code")) return false;
  const href = String(mark.attrs.href);
  return href === text || href === md.normalizeLink(text) || href === `mailto:${text}`;
}
const AUTOLINK_RE = /^([a-z][a-z0-9+.-]{1,31}:[^\s<>]*|[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(\.[\w-]+)*)$/i;

const serializer: MarkdownSerializer = new MarkdownSerializer(
  {
    paragraph(state, node) {
      state.renderInline(nestInline(node));
      state.closeBlock(node);
    },
    heading(state, node) {
      state.write(state.repeat("#", node.attrs.level) + " ");
      state.renderInline(nestInline(onOneLine(node)), false);
      state.closeBlock(node);
    },
    blockquote(state, node) {
      state.wrapBlock("> ", null, node, () => state.renderContent(node));
    },
    codeBlock(state, node) {
      const lang =
        typeof node.attrs.language === "string" ? node.attrs.language : "";
      const code = node.textContent;
      const fence = fenceFor(code, lang);
      state.write(fence + lang + "\n");
      for (const line of code === "" ? [] : code.split("\n")) {
        // A blank line stays blank inside a list or a quote, with no spaces added.
        if (line) state.write(line + "\n");
        else writer(state).out += writer(state).delim.trimEnd() + "\n";
      }
      state.write(fence);
      state.closeBlock(node);
    },
    horizontalRule(state, node, parent, index) {
      // `- ---` is a rule itself, not a list item holding one.
      state.write(parent.type.name === "listItem" && index === 0 ? "***" : "---");
      state.closeBlock(node);
    },
    bulletList(state, node) {
      renderList(state, node, () => "- ");
    },
    orderedList(state, node) {
      const start =
        typeof node.attrs.start === "number" ? node.attrs.start : 1;
      renderList(state, node, (i) => `${start + i}. `);
    },
    listItem(state, node) {
      state.renderContent(withoutEmptyStart(node));
    },
    taskList(state, node) {
      renderList(state, node, () => "- ");
    },
    taskItem(state, node) {
      state.write(node.attrs.checked ? "[x] " : "[ ] ");
      state.renderContent(node);
    },
    table(state, node) {
      const rows: string[][] = [];
      node.forEach((row) => {
        const cells: string[] = [];
        row.forEach((cell) => cells.push(cellMarkdown(cell)));
        rows.push(cells);
      });
      if (rows.length === 0) return;
      const [header, ...body] = rows;
      const rules: string[] = [];
      node.firstChild?.forEach((cell) => rules.push(COLUMN_RULE[String(cell.attrs.align)] ?? "---"));
      [header, rules, ...body].forEach((cells, i) => {
        if (i > 0) state.ensureNewLine();
        state.write("| " + cells.join(" | ") + " |");
      });
      state.closeBlock(node);
    },
    tableRow() {},
    tableHeader() {},
    tableCell() {},
    image(state, node) {
      // Obsidian's `![[target|…]]` goes back as it came, `|…` and all.
      if (typeof node.attrs.embed === "string") {
        const embed = node.attrs.embed ? `|${node.attrs.embed}` : "";
        state.write(`![[${String(node.attrs.src ?? "")}${embed}]]`);
        return;
      }
      const alt = state.esc(String(node.attrs.alt ?? ""));
      const src = String(node.attrs.src ?? "");
      state.write(`![${alt}](${linkAddress(src)}${linkTitle(node.attrs.title)})`);
    },
    hardBreak(state, node, parent, index) {
      for (let i = index + 1; i < parent.childCount; i++) {
        if (parent.child(i).type !== node.type) {
          state.write("\\\n");
          return;
        }
      }
    },
    // `[@Label](agent:<id>)` — a plain link, so any markdown reader degrades to
    // readable text. Strip `]`/newlines from the label so the link can't break.
    mention(state, node) {
      const label = String(node.attrs.label ?? "").replace(/[\]\r\n]/g, "");
      const id = encodeURIComponent(String(node.attrs.id ?? ""));
      state.write(`[@${label}](${MENTION_HREF_PREFIX}${id})`);
    },
    text(state, node) {
      state.text(node.text ?? "", false);
    },
  },
  {
    bold: defaultMarkdownSerializer.marks.strong,
    italic: defaultMarkdownSerializer.marks.em,
    strike: {
      open: "~~",
      close: "~~",
      mixable: true,
      expelEnclosingWhitespace: true,
    },
    highlight: {
      open: "==",
      close: "==",
      mixable: true,
      expelEnclosingWhitespace: true,
    },
    // Tags, not delimiters: a space just inside them is fine.
    underline: { open: "<u>", close: "</u>", mixable: true },
    link: {
      open: (_state, mark, parent, index) => (isAutolink(mark, parent, index) ? "<" : "["),
      close: (_state, mark, parent, index) =>
        // At the end of a line `index` is past the last node; the link ends at the one before.
        isAutolink(mark, parent, index - 1) ? ">" : `](${linkAddress(String(mark.attrs.href ?? ""))}${linkTitle(mark.attrs.title)})`,
      mixable: true,
    },
    code: {
      open(_state: MarkdownSerializerState, _mark, parent, index) {
        return backticksFor(parent.child(index), -1);
      },
      close(_state: MarkdownSerializerState, _mark, parent, index) {
        return backticksFor(parent.child(index - 1), 1);
      },
      escape: false,
    },
  },
  { hardBreakNodeName: "hardBreak" }
);

// ---- Parser (markdown -> doc) ----------------------------------------------

const md = MarkdownIt("commonmark", { html: false })
  .enable(["table", "strikethrough"])
  .use(markdownItMark)
  .use(wikiEmbedPlugin)
  .use(markbaseRules);

/** The token of a character that was not typed as it shows: see `AsWritten`. */
const AS_WRITTEN_TOKEN = "as_written";

// Before text_join, which turns `\*`, `&nbsp;` and the like into plain text and
// forgets how they were written. A break inside a paragraph shows as a space.
md.core.ruler.before("text_join", AS_WRITTEN_TOKEN, (state) => {
  for (const block of state.tokens) {
    let inMention = false;
    for (const tok of block.children ?? []) {
      // A mention is one node made from its link's text, which has no marks.
      if (tok.type === "link_open") inMention = !!tok.attrGet("href")?.startsWith(MENTION_HREF_PREFIX);
      else if (tok.type === "link_close") inMention = false;
      if (inMention) continue;
      if (tok.type === "softbreak") {
        tok.type = AS_WRITTEN_TOKEN;
        tok.content = " ";
        tok.markup = "\n";
      } else if (tok.type === "text_special" && tok.markup !== tok.content) {
        tok.type = AS_WRITTEN_TOKEN;
      }
    }
  }
});

// `*(*a*)*` is italic inside italic, which the editor holds as one. The parser
// ends a mark at the first token that closes it, so the inner pair is left out.
md.core.ruler.push("nested_marks", (state) => {
  for (const block of state.tokens) {
    if (!block.children) continue;
    const depth: Record<string, number> = {};
    block.children = block.children.filter((tok) => {
      if (!/^(em|strong|s|mark|u)_(open|close)$/.test(tok.type)) return true;
      if (tok.nesting === 1) return (depth[tok.tag] = (depth[tok.tag] ?? 0) + 1) === 1;
      return --depth[tok.tag] === 0;
    });
  }
});

/** The words of an image's description: `![a *b*](…)` describes it as "a b". */
const wordsOf = (tokens: Token[] | null): string =>
  (tokens ?? []).map((t) => (t.type === "image" ? wordsOf(t.children) : t.type === "hardbreak" ? " " : t.content)).join("");

const cellAlign = (tok: Token): { align: string | null } => ({
  align: /text-align:(left|center|right)/.exec(tok.attrGet("style") ?? "")?.[1] ?? null,
});

/**
 * Allow `file:` links; keep refusing the ones that can execute.
 *
 * markdown-it's default validateLink rejects `vbscript:`, `javascript:`, `file:`
 * and non-image `data:` alike. Lumping `file:` in with the script protocols
 * costs a real feature: a vault holds notes ABOUT documents that live elsewhere
 * — a passport scan in iCloud Drive, a PDF in Downloads — and a checklist of
 * them is worth nothing if the entries aren't links. They were not merely
 * unclickable; the mark was never created, so `[name](file://…)` rendered as its
 * literal markdown source.
 *
 * `javascript:` and `vbscript:` stay refused: those execute in the page, which is
 * a different kind of thing entirely from naming a file on disk. Opening what a
 * file: link points at is guarded separately, where it belongs — the desktop
 * shell refuses anything macOS would run rather than open.
 */
const EXECUTABLE_PROTO = /^(vbscript|javascript):/;
const DATA_IMAGE = /^data:image\/(gif|png|jpeg|webp);/;
md.validateLink = (url: string): boolean => {
  const link = url.trim().toLowerCase();
  if (EXECUTABLE_PROTO.test(link)) return false;
  if (link.startsWith("data:")) return DATA_IMAGE.test(link);
  return true;
};

// TipTap table cells are block-level (they contain paragraphs), but markdown-it
// puts inline content directly inside th/td. Wrap each cell's content in a
// paragraph so it fits the schema.
md.core.ruler.push("wrap_table_cells", (state) => {
  const out: (typeof state.tokens)[number][] = [];
  for (const tok of state.tokens) {
    if (tok.type === "th_close" || tok.type === "td_close") {
      out.push(new state.Token("paragraph_close", "p", -1));
    }
    out.push(tok);
    if (tok.type === "th_open" || tok.type === "td_open") {
      out.push(new state.Token("paragraph_open", "p", 1));
    }
  }
  state.tokens = out;
  return true;
});

const parser = new MarkdownParser(docSchema, md, {
  blockquote: { block: "blockquote" },
  paragraph: { block: "paragraph" },
  list_item: { block: "listItem" },
  bullet_list: { block: "bulletList" },
  ordered_list: {
    block: "orderedList",
    getAttrs: (tok) => ({ start: Number(tok.attrGet("start") ?? 1) }),
  },
  heading: {
    block: "heading",
    getAttrs: (tok) => ({ level: Number(tok.tag.slice(1)) }),
  },
  code_block: { block: "codeBlock", noCloseToken: true },
  fence: {
    block: "codeBlock",
    getAttrs: (tok) => ({ language: tok.info || null }),
    noCloseToken: true,
  },
  hr: { node: "horizontalRule" },
  image: {
    node: "image",
    getAttrs: (tok) => ({
      src: tok.attrGet("src"),
      title: tok.attrGet("title") || null,
      alt: wordsOf(tok.children) || null,
    }),
  },
  // `![[diagram.png|300]]`: the same image node, marked with its `|…` so it is
  // written back as an embed.
  [WIKI_EMBED_TOKEN]: {
    node: "image",
    getAttrs: (tok) => ({
      src: tok.attrGet("src"),
      alt: tok.content || null,
      width: Number(tok.attrGet("width")) || null,
      height: Number(tok.attrGet("height")) || null,
      embed: (tok.meta as WikiEmbedMeta).embed,
    }),
  },
  hardbreak: { node: "hardBreak" },
  [AS_WRITTEN_TOKEN]: {
    mark: AS_WRITTEN,
    getAttrs: (tok) => ({ text: tok.content, source: tok.markup }),
    noCloseToken: true,
  },
  // GFM tables. thead/tbody are structural wrappers with no schema node.
  table: { block: "table" },
  thead: { ignore: true },
  tbody: { ignore: true },
  tr: { block: "tableRow" },
  th: { block: "tableHeader", getAttrs: cellAlign },
  td: { block: "tableCell", getAttrs: cellAlign },
  em: { mark: "italic" },
  strong: { mark: "bold" },
  s: { mark: "strike" },
  mark: { mark: "highlight" },
  u: { mark: "underline" },
  link: {
    mark: "link",
    getAttrs: (tok) => ({
      href: tok.attrGet("href"),
      title: tok.attrGet("title") || null,
    }),
  },
  code_inline: { mark: "code", noCloseToken: true },
});

// ---- Public API ------------------------------------------------------------

/** One line's tokens as the document's parser reads them: what typing it should show. */
export function inlineTokens(line: string): Token[] {
  return md.parseInline(line, {})[0]?.children ?? [];
}

/** What an entity ("&amp;") reads as; itself when it is not one. */
export function entityText(entity: string): string {
  return md.utils.unescapeAll(entity);
}

// markdown-it (CommonMark) parses "- [ ] todo" as a normal bullet item with the
// literal text "[ ] todo". Convert those items into interactive
// taskList/taskItem nodes, stripping the "[ ] "/"[x] " prefix. A list that mixes
// them with plain items becomes a taskList and a bulletList side by side, since
// the schema has no list that holds both; renderList writes them back as one.
function isTaskItem(item: Node): boolean {
  if (item.type.name !== "listItem") return false;
  const para = item.firstChild;
  return (
    !!para &&
    para.type.name === "paragraph" &&
    TASK_RE.test(para.textContent) &&
    // `\[ ]` is the text "[ ]", which is what its author escaped it for.
    !para.firstChild?.marks.some((m) => m.type.name === AS_WRITTEN)
  );
}

function stripPrefix(paragraph: Node, count: number): Node {
  const content: Node[] = [];
  let removed = 0;
  paragraph.forEach((child) => {
    if (removed < count && child.isText && child.text) {
      const take = Math.min(count - removed, child.text.length);
      removed += take;
      const rest = child.text.slice(take);
      if (rest) content.push(docSchema.text(rest, child.marks));
    } else {
      content.push(child);
    }
  });
  return paragraph.copy(Fragment.fromArray(content));
}

function toTaskItem(item: Node): Node {
  const para = item.firstChild;
  const match = para ? para.textContent.match(TASK_RE) : null;
  if (!para || !match) return item;
  const checked = match[1].toLowerCase() === "x";
  const rest: Node[] = [stripPrefix(para, match[0].length)];
  item.forEach((child, _offset, index) => {
    if (index > 0) rest.push(child);
  });
  return docSchema.node("taskItem", { checked }, rest);
}

function transformTaskLists(node: Node): Node {
  if (node.isText || node.isLeaf) return node;
  const children: Node[] = [];
  node.forEach((child) => {
    const next = transformTaskLists(child);
    children.push(...(next.type.name === "bulletList" ? splitTasks(next) : [next]));
  });
  return node.copy(Fragment.fromArray(children));
}

/** A bullet list as the runs of boxes and of plain items it is made of. */
function splitTasks(list: Node): Node[] {
  const runs: Array<{ tasks: boolean; items: Node[] }> = [];
  list.forEach((item) => {
    const tasks = isTaskItem(item);
    const last = runs.at(-1);
    if (last?.tasks === tasks) last.items.push(item);
    else runs.push({ tasks, items: [item] });
  });
  return runs.map(({ tasks, items }) =>
    tasks ? docSchema.node("taskList", null, items.map(toTaskItem)) : list.copy(Fragment.fromArray(items))
  );
}

// The editor keeps a trailing paragraph so the cursor can rest after the last
// block. If parsed markdown ends in a list/table/heading/etc., the editor would
// append one on load and commit a spurious no-op version — so we append it here,
// making the loaded doc stable. docToMarkdown drops trailing empty paragraphs,
// so the markdown itself stays clean.
function ensureTrailingParagraph(doc: Node): Node {
  if (doc.lastChild?.type.name === "paragraph") return doc;
  const children: Node[] = [];
  doc.forEach((child) => children.push(child));
  children.push(docSchema.node("paragraph"));
  return docSchema.node("doc", null, children);
}

// Markdown has no mention node, so `[@Label](agent:<id>)` parses back as a link.
// Lift those into real `mention` atoms, mirroring the serializer, so a doc
// survives a markdown round-trip with its mentions intact.
function liftMentions(node: Node): Node {
  if (node.isText) {
    const link = node.marks.find((m) => m.type.name === "link");
    const href = typeof link?.attrs.href === "string" ? link.attrs.href : "";
    if (!href.startsWith(MENTION_HREF_PREFIX)) return node;
    const id = decodeURIComponent(href.slice(MENTION_HREF_PREFIX.length));
    const label = (node.text ?? "").replace(/^@/, "");
    return docSchema.node("mention", { id, label });
  }
  if (node.childCount === 0) return node;
  const children: Node[] = [];
  node.forEach((child) => children.push(liftMentions(child)));
  return node.copy(Fragment.fromArray(children));
}

export function markdownToDoc(markdown: string): Node {
  // Same splitter deriveTitle uses, so the title a document shows and the
  // frontmatter node it renders can never disagree about where the body starts.
  const { frontmatter, body } = splitFrontmatter(markdown);

  const parsed = parser.parse(body);
  if (!parsed) throw new Error("Failed to parse markdown");
  let doc = liftMentions(transformTaskLists(parsed));

  if (frontmatter) {
    const fmNode = docSchema.node("frontmatter", { data: frontmatter });
    const children: Node[] = [fmNode];
    doc.forEach((child) => children.push(child));
    doc = docSchema.node("doc", null, children);
  }
  return ensureTrailingParagraph(doc);
}

/**
 * Write lists tight — one line per item, no blank line between them.
 *
 * prosemirror-markdown decides this from `node.attrs.tight`, falling back to
 * this option. TipTap's list nodes carry no such attribute, so every list was
 * written loose:
 *
 *     - one          becomes      - one
 *     - two                       <blank>
 *     - three                     - two
 *                                 <blank>
 *                                 - three
 *
 * That is not a formatting preference, it is the file changing under the user.
 * Every list in every document grew blank lines on the way back to disk, and
 * again on every save after that.
 *
 * The cost: a list the author wrote LOOSE, deliberately, comes back tight. That
 * distinction is already gone by this point — the schema has no attribute to
 * carry it, so the parser drops it — and between mangling the common case and
 * flattening the rare one, tight is the honest default. Keeping looseness would
 * mean a `tight` attribute on the list nodes, which changes stored doc_json.
 */
const SERIALIZE_OPTIONS = { tightLists: true } as const;

export function docToMarkdown(doc: Node): string {
  const first = doc.firstChild;
  if (first && first.type.name === "frontmatter") {
    const data = (first.attrs.data ?? {}) as Record<string, JSONValue>;
    const bodyChildren: Node[] = [];
    doc.forEach((child, _offset, index) => {
      if (index > 0) bodyChildren.push(child);
    });
    const body = serializer.serialize(docSchema.node("doc", null, bodyChildren), SERIALIZE_OPTIONS);
    if (Object.keys(data).length === 0) return body;
    return `---\n${yamlDump(data, YAML_OPTIONS).trimEnd()}\n---\n\n${body}`;
  }
  return serializer.serialize(doc, SERIALIZE_OPTIONS);
}

// Serialize a stored doc_json straight to markdown — for exports/downloads —
// so callers don't need prosemirror. Returns "" if the JSON doesn't parse
// under the current schema (same guard as docJsonIsValid).
export function docJsonToMarkdown(docJson: DocJSON): string {
  try {
    return docToMarkdown(Node.fromJSON(docSchema, docJson));
  } catch {
    return "";
  }
}

// A valid empty document (one empty paragraph) — the starting state for a
// brand-new doc.
export function emptyDoc(): Node {
  return docSchema.node("doc", null, [docSchema.node("paragraph")]);
}

/**
 * The empty document as plain JSON: the editor's first frame, before the CRDT
 * replaces it. `emptyDoc().toJSON()` is not plain: ProseMirror hands out its
 * own `attrs` objects, which have no prototype, and React refuses to pass such
 * an object from a server page to a client component, so the page answers 500.
 */
export function emptyDocJson(): DocJSON {
  return JSON.parse(JSON.stringify(emptyDoc())) as DocJSON;
}

/**
 * The document's title, or null when it has none yet (callers fall back to the
 * filename).
 *
 * Order matters, and the previous rule — "the first heading of any level,
 * anywhere" — was wrong in a way that destroyed files. A Hexo post carries its
 * real title in YAML frontmatter and its first markdown heading is an `##`
 * twenty lines down: `## TL;DR`, `## The setup`. Because the title renames the
 * file (path-follows-title), editing such a post renamed
 * `prometheus-behind-nat-reverse-tunnel.md` to `The setup.md` and moved the
 * original to .trash. Two posts were retitled to a section heading of their own
 * body that way, and two of them collided on `TL;DR.md`.
 *
 * So: the frontmatter's `title` wins, because a document that states its own
 * title is not guessing. Failing that, only a LEADING h1 counts — a heading that
 * is the first thing in the body, which is what "the title of this document"
 * looks like in a Markbase-native doc. A heading buried in the body is a
 * section, never a title.
 */
export function deriveTitle(markdown: string): string | null {
  const { frontmatter, body } = splitFrontmatter(markdown);
  const declared = frontmatter?.title;
  if (typeof declared === "string" && declared.trim()) return declared.trim();
  return leadingH1(body);
}

/**
 * Has this document never been given a name?
 *
 * The dividing line for automatic titling. A document that already carries a name
 * — because a file declared it, because a filename supplied it, or because someone
 * typed it — has been named, and deriving a fresh title for it means overwriting a
 * decision that was already made. Only a document with nothing to overwrite is
 * safe to name automatically.
 */
export function isUntitled(title: string | null | undefined): boolean {
  const trimmed = (title ?? "").trim();
  return trimmed === "" || trimmed.toLowerCase() === "untitled";
}

/**
 * The title to show above a document's text, or null when the text opens with
 * an h1 and so says it already. Many do not: the dream's pages, and files an
 * agent or another app wrote. `title` is what the document is called; one the
 * text declares in its front matter wins, as in deriveTitle.
 */
export function titleAbove(doc: Node, title: string): string | null {
  const first = doc.firstChild;
  const front = first?.type.name === "frontmatter" ? first : null;
  const opening = front ? doc.maybeChild(1) : first;
  if (opening?.type.name === "heading" && opening.attrs.level === 1) return null;
  const declared = (front?.attrs.data as { title?: unknown } | null | undefined)?.title;
  const shown = (typeof declared === "string" && declared.trim()) || title.trim();
  return isUntitled(shown) ? null : shown;
}

/**
 * An h1 that opens the document, or null. The FIRST non-blank line has to be it:
 * once any other content has appeared, a later heading is a section of the body.
 */
export function leadingH1(markdown: string): string | null {
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = line.match(/^\s{0,3}#\s+(.+?)\s*$/);
    return match ? match[1].trim() || null : null;
  }
  return null;
}

/**
 * The markdown with its leading h1 reading `title`, or unchanged when there is
 * no leading h1 — a document without one is not given one, since the heading is
 * the author's to write. The counterpart of leadingH1: a rename made in the
 * sidebar reaches the heading, the way a heading typed in the body reaches the
 * sidebar.
 */
export function retitleLeadingH1(markdown: string, title: string): string {
  const next = title.trim();
  if (!next) return markdown;
  const fm = markdown.match(FRONTMATTER_RE);
  const head = fm ? fm[0] : "";
  const body = markdown.slice(head.length);
  const lines = body.split(/(\r?\n)/);
  for (let i = 0; i < lines.length; i += 2) {
    if (!lines[i].trim()) continue;
    const match = lines[i].match(/^(\s{0,3}#\s+)(.+?)(\s*)$/);
    if (!match || match[2] === next) return markdown;
    lines[i] = `${match[1]}${next}${match[3]}`;
    return head + lines.join("");
  }
  return markdown;
}

/**
 * Split a leading YAML frontmatter block off the body. Malformed YAML yields no
 * frontmatter and an untouched body — leave it in the text rather than lose it.
 */
export function splitFrontmatter(markdown: string): {
  frontmatter: Record<string, JSONValue> | null;
  body: string;
} {
  const match = markdown.match(FRONTMATTER_RE);
  if (!match) return { frontmatter: null, body: markdown };
  try {
    const parsed = yamlLoad(match[1], YAML_OPTIONS);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return {
        frontmatter: parsed as Record<string, JSONValue>,
        body: markdown.slice(match[0].length),
      };
    }
  } catch {
    // malformed frontmatter — leave it in the body rather than lose it
  }
  return { frontmatter: null, body: markdown };
}

/** `target` with the frontmatter block of `source` in place of its own: the raw text, never re-serialized. */
export function withFrontmatterOf(target: string, source: string): string {
  const head = (m: string): string => m.slice(0, m.length - splitFrontmatter(m).body.length);
  const want = head(source);
  const have = head(target);
  return want === have ? target : want + target.slice(have.length);
}

/** Where one change unit sits in a markdown text: lines `start` up to, not including, `end`. */
export interface LineRange {
  start: number;
  end: number;
}

/**
 * The source lines of each change unit (a top-level block, or one item of a
 * top-level list, as forEachChangeUnit counts them), in the lines of the whole
 * text, frontmatter included. markdown-it's block tokens carry the lines they
 * came from; the parser turns each top-level one into one node, so the two
 * line up. The trailing paragraph markdownToDoc adds has no lines: it is not
 * here.
 */
export function unitLineRanges(markdown: string): LineRange[] {
  const { body } = splitFrontmatter(markdown);
  const offset = markdown.slice(0, markdown.length - body.length).split("\n").length - 1;
  const out: LineRange[] = [];
  let list = false;
  for (const tok of md.parse(body, {})) {
    if (tok.level === 0 && (tok.type === "bullet_list_open" || tok.type === "ordered_list_open")) list = true;
    else if (tok.level === 0 && (tok.type === "bullet_list_close" || tok.type === "ordered_list_close")) list = false;
    else if (tok.map && ((list && tok.level === 1 && tok.type === "list_item_open") || (!list && tok.level === 0 && tok.nesting !== -1))) {
      out.push({ start: tok.map[0] + offset, end: tok.map[1] + offset });
    }
  }
  return out;
}

// Whether a stored doc_json parses under the current schema. Used to guard docs
// created before a schema change (their JSON uses old node names).
export function docJsonIsValid(docJson: DocJSON): boolean {
  try {
    Node.fromJSON(docSchema, docJson);
    return true;
  } catch {
    return false;
  }
}

/** The lines of a text, without the empty one a trailing newline leaves. */
export function linesOf(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}
