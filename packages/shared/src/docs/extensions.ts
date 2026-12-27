import { JoinAdjacentLists } from "./join-adjacent-lists";
import { StarterKit } from "@tiptap/starter-kit";
import { Image } from "@tiptap/extension-image";
import { Link } from "@tiptap/extension-link";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableCell } from "@tiptap/extension-table-cell";
import { TaskList } from "@tiptap/extension-task-list";
import { TaskItem } from "@tiptap/extension-task-item";
import { Highlight } from "@tiptap/extension-highlight";
import { Code } from "@tiptap/extension-code";
import { Underline } from "@tiptap/extension-underline";
import { Extension, Mark, Node, type Extensions } from "@tiptap/core";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { AS_WRITTEN } from "./inline-nesting";
import { addressesIn } from "./markdown-rules";

// Indent paragraphs/headings with Tab (Shift-Tab outdents). Inside a list, Tab
// still nests the item. The indent is a block attribute rendered as left padding.
// (It lives in doc_json; markdown has no paragraph-indent, so a markdown-mode
// round-trip drops it.)
const MAX_INDENT = 8;
const INDENT_TYPES = ["paragraph", "heading"];

export const Indent = Extension.create({
  name: "indent",
  addGlobalAttributes() {
    return [
      {
        types: INDENT_TYPES,
        attributes: {
          indent: {
            default: 0,
            renderHTML: (attrs) => {
              const level = Number(attrs.indent) || 0;
              return level > 0
                ? { style: `padding-left: ${level * 1.5}rem` }
                : {};
            },
            parseHTML: (el) => {
              const pl = parseFloat(el.style?.paddingLeft || "");
              return Number.isFinite(pl) && pl > 0 ? Math.round(pl / 24) : 0;
            },
          },
        },
      },
    ];
  },
  addKeyboardShortcuts() {
    const shift = (delta: number): boolean => {
      const editor = this.editor;
      if (
        delta > 0 &&
        (editor.commands.sinkListItem("listItem") ||
          editor.commands.sinkListItem("taskItem"))
      ) {
        return true;
      }
      if (
        delta < 0 &&
        (editor.commands.liftListItem("listItem") ||
          editor.commands.liftListItem("taskItem"))
      ) {
        return true;
      }
      return editor.commands.command(({ tr, state, dispatch }) => {
        let changed = false;
        const { from, to } = state.selection;
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (!INDENT_TYPES.includes(node.type.name)) return;
          const cur = Number(node.attrs.indent) || 0;
          const next = Math.min(MAX_INDENT, Math.max(0, cur + delta));
          if (next !== cur) {
            changed = true;
            if (dispatch) {
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
            }
          }
        });
        return changed;
      });
    };
    // Always consume Tab so focus stays in the editor.
    return {
      Tab: () => {
        shift(1);
        return true;
      },
      "Shift-Tab": () => {
        shift(-1);
        return true;
      },
    };
  },
});

// Strike (from StarterKit) only binds `Mod-Shift-s` by default. Add the
// widely-expected `Mod-Shift-x` (⌘⇧X / Ctrl+Shift+X) so it toggles strikethrough
// too. Client-only behaviour; contributes nothing to the schema.
export const StrikeShortcut = Extension.create({
  name: "strikeShortcut",
  addKeyboardShortcuts() {
    return {
      "Mod-Shift-x": () => this.editor.commands.toggleStrike(),
    };
  },
});

// Written `<u>words</u>` (see markdown-rules.ts). A link pasted from Google Docs
// or a web page comes with an underline of its own, which every link here has
// already, so it is not saved as one.
const LinkedUnderline = Underline.extend({
  addProseMirrorPlugins() {
    const without = (content: Fragment): Fragment => {
      const nodes: PMNode[] = [];
      content.forEach((node) => {
        const linked = node.marks.some((m) => m.type.name === "link");
        nodes.push(linked ? node.mark(node.marks.filter((m) => m.type !== this.type)) : node.isText ? node : node.copy(without(node.content)));
      });
      return Fragment.fromArray(nodes);
    };
    return [
      new Plugin({
        props: { transformPasted: (slice) => new Slice(without(slice.content), slice.openStart, slice.openEnd) },
      }),
    ];
  },
});

// Cmd/Ctrl+A selects the document's text, the way it does everywhere else.
// NodeRange (the drag handle's block selection) binds the same key to a
// block-range selection that hides the native highlight and draws nothing in
// its place, so the key looked dead. The higher priority puts this binding
// ahead of it. Client-only; contributes nothing to the schema.
export const SelectAllShortcut = Extension.create({
  name: "selectAllShortcut",
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      "Mod-a": () => this.editor.commands.selectAll(),
    };
  },
});

// Document frontmatter (YAML `---` block) as a single top-of-doc node holding
// the properties object in an attribute. Schema-only here (shared client +
// server); the client attaches a node view that renders the Properties panel.
export const Frontmatter = Node.create({
  name: "frontmatter",
  group: "block",
  atom: true,
  selectable: false,
  draggable: false,
  addAttributes() {
    return { data: { default: {} } };
  },
  parseHTML() {
    return [{ tag: "div[data-frontmatter]" }];
  },
  renderHTML() {
    return ["div", { "data-frontmatter": "" }];
  },
});

// An @mention of a named agent session. An inline atom so it can't be edited
// apart — you delete the whole chip. `id` is the agent_sessions row it refers to;
// `label` is the name shown at the time it was inserted (kept so the chip still
// reads sensibly if the session is later renamed or deleted).
//
// Markdown round-trip: `[@Label](agent:<id>)` — see markdown.ts. Encoding it as a
// link means any markdown consumer degrades gracefully to readable text.
export const MENTION_HREF_PREFIX = "agent:";

export const Mention = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  draggable: false,
  addAttributes() {
    return { id: { default: null }, label: { default: "" } };
  },
  parseHTML() {
    return [{ tag: "span[data-mention]" }];
  },
  renderHTML({ node }) {
    return [
      "span",
      { "data-mention": "", "data-id": String(node.attrs.id ?? "") },
      `@${node.attrs.label}`,
    ];
  },
  renderText({ node }) {
    return `@${node.attrs.label}`;
  },
});

// Inline code can also be a link, bold or struck through: [`foo()`](…) and
// **`npm run`** are ordinary markdown. TipTap's own refuses every other mark, so
// opening a document took the link off the code, and saving it lost the address.
// Last in the schema's order, because in markdown code is always the innermost.
const InlineCode = Code.extend({ excludes: AS_WRITTEN, priority: 1 });

// How the author wrote a character that shows as another: `\*` shows a star,
// `&nbsp;` a space, and a line break inside a paragraph a space too. Saving
// wrote what shows, so `\*` became `*` (and the words after it italic), and a
// callout or a list of footnotes ran together on one line. The mark draws
// nothing; it only lets markdown.ts write the character back as it was. Text
// typed beside it does not take it.
export const AsWritten = Mark.create({
  name: AS_WRITTEN,
  inclusive: false,
  addAttributes() {
    return { text: { default: "" }, source: { default: "" } };
  },
  parseHTML() {
    return [
      {
        tag: "span[data-as-written]",
        getAttrs: (el) => ({ text: el.textContent ?? "", source: el.getAttribute("data-as-written") ?? "" }),
      },
    ];
  },
  renderHTML({ mark }) {
    return ["span", { "data-as-written": String(mark.attrs.source) }, 0];
  },
});

// THE shared TipTap extension set. One definition drives the schema on BOTH
// sides: the client editor is configured with these, and the server derives its
// ProseMirror schema from the same list via getSchema() (see schema.ts). Adding
// an extension here changes the schema in lockstep, so steps still apply and
// markdown stays consistent.
//
// StarterKit covers CommonMark (paragraph, heading, lists, blockquote, code,
// codeBlock, hr, hardBreak) plus bold/italic/strike/code marks. We add Link,
// Image, GFM tables, and task lists on top.
export const docExtensions: Extensions = [
  Frontmatter,
  // Side-by-side lists of one kind become one list, as they are in markdown.
  JoinAdjacentLists,
  StarterKit.configure({
    // Link is added explicitly below so we control its options.
    link: false,
    // Undo/redo is handled by the doc's Y.UndoManager (see the YUndo extension),
    // not ProseMirror history — the stack must live on the CRDT so it survives
    // editor rebinds and reverts only the local author's edits. Schema-neutral.
    undoRedo: false,
    // Replaced below by one that combines with other marks.
    code: false,
    // Added below, without the underline of pasted links.
    underline: false,
  }),
  InlineCode,
  AsWritten,
  Link.configure({
    // The app routes clicks itself (see DocEditor's handleClick), because a
    // reference to another document in the vault is written as a relative path —
    // `[notes](learning/notes.md)`. Left to the extension, that is opened as a
    // URL: the browser resolves it against the app's origin, and in Electron the
    // window-open handler then sends it to the SYSTEM BROWSER. An internal
    // reference must open the document, not leave the app.
    openOnClick: false,
    autolink: true,
    // The same addresses a published page links. Left to guess, typing README.md
    // saved a link to a website of that name.
    shouldAutoLink: (url) => addressesIn(url).some((a) => a.from === 0 && a.to === url.length),
    defaultProtocol: "https",
    // Tiptap validates hrefs too, and `file` is not in its default allow-list —
    // so even once markdown-it produces the link, the mark would be dropped here.
    // Both gates have to agree or the link silently becomes plain text.
    protocols: ["file"],
    HTMLAttributes: { target: "_blank", rel: "noopener noreferrer nofollow" },
  }),
  // Markdown images are INLINE (`text ![a](b.png) more` is legal), but TipTap's
  // Image defaults to a block node. With a block image, prosemirror-markdown
  // can't place markdown-it's inline image token inside a `inline*` paragraph, so
  // ProseMirror dropped the paragraph's whole content — the image AND the text
  // around it. Inline matches markdown and round-trips (roadmap B0 / BUG-1).
  //
  // `embed` marks an image written as Obsidian's `![[diagram.png|300]]`: what
  // follows the `|` as written ("" for none), so the serializer writes the
  // embed back rather than turning it into `![](…)`. Null for every other image,
  // so stored documents without it read exactly as before.
  Image.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        embed: {
          default: null,
          parseHTML: (el) => el.getAttribute("data-embed"),
          renderHTML: (attrs: { embed?: string | null }) =>
            typeof attrs.embed === "string" ? { "data-embed": attrs.embed } : {},
        },
      };
    },
  }).configure({ inline: true }),
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  TaskList,
  TaskItem.configure({ nested: true }),
  Highlight,
  Indent,
  StrikeShortcut,
  LinkedUnderline,
  Mention,
];
