import { describe, it, expect } from "vitest";
import MarkdownIt from "markdown-it";
import type { Mark, Node } from "@tiptap/pm/model";
import { markdownToDoc } from "../../src/docs/markdown";
import { addressesIn } from "../../src/docs/markdown-rules";
import { markdownToHtml } from "../../src/docs/html";
import commonmark from "./fixtures/commonmark-0.31.2.json";
import gfm from "./fixtures/gfm-0.29-extensions.json";

// The same examples as markdown-spec.test.ts, against the HTML the specs give
// for them: what the editor shows when a document opens, and what a published
// page draws.

// ---- HTML, down to what a reader sees --------------------------------------

const INLINE = new Set(["em", "strong", "del", "code", "a"]);
const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"' };
const plain = (html: string): string => html.replace(/&(amp|lt|gt|quot);/g, (_, name: string) => entities[name]);

/**
 * The blocks of a page and the text in them, each run with the formatting on it.
 * Bold inside italic and italic inside bold look the same, and so do a list's
 * tight and loose spacing here, which the editor does not keep.
 */
function shown(html: string): string[] {
  const out: string[] = [];
  let open: string[] = [];
  let run = { marks: "", text: "" };
  let inPre = false;
  const flush = (): void => {
    if (run.text) out.push(`${run.marks}|${run.text}`);
    run = { marks: "", text: "" };
  };
  const add = (text: string): void => {
    const marks = [...new Set(open)].sort().join(" ");
    if (marks !== run.marks) flush();
    run = { marks, text: run.text + text };
  };
  // GitHub writes a strike as <del>, markdown-it as <s>.
  for (const [tag, close, name, attrs] of html.replace(/<(\/?)s>/g, "<$1del>").matchAll(/<(\/?)([a-z][a-z0-9]*)((?:\s[^<>]*)?)>|[^<]+|</g)) {
    if (!name) {
      add(inPre ? plain(tag) : plain(tag).replace(/\s+/g, " "));
    } else if (INLINE.has(name) && !inPre) {
      const at = open.findLastIndex((m) => m.split("(")[0] === name);
      if (close) open = open.filter((_, i) => i !== at);
      else open = [...open, name === "a" ? `a(${plain(attrs.replace(/ (class|target|rel)="[^"]*"/g, ""))})` : name];
    } else if (name === "img" || name === "input" || name === "br") {
      const checked = /\bchecked/.test(attrs);
      add(name === "input" ? `<box ${checked}>` : `<${name}${plain(attrs).replace(/\s*\/$/, "")}>`);
    } else if (!["thead", "tbody"].includes(name) && !(name === "code" && inPre)) {
      flush();
      if (name === "pre") inPre = !close;
      const start = /start="\d+"/.exec(attrs)?.[0] ?? "";
      const align = /(?:align="|text-align:)(\w+)/.exec(attrs)?.[1] ?? "";
      out.push(`<${close}${name}${start}${align}>`);
    } else if (name === "code") {
      const language = /class="language-([^"\s]*)/.exec(attrs)?.[1];
      if (language) out.push(`language ${plain(language)}`);
    }
  }
  flush();
  // Space beside a block or a line break is not seen, nor is a paragraph's own edge in a list.
  let pre = false;
  return out
    .map((part) => {
      if (/^<\/?pre>$/.test(part)) pre = part === "<pre>";
      return pre || part.startsWith("<") ? part : part.replace(/\s*(<br>)\s*/g, "$1");
    })
    .map((part, i, all) => {
      if (part.startsWith("<") || all[i - 1]?.startsWith("language") || all[i - 1] === "<pre>") return part;
      const starts = i === 0 || all[i - 1].startsWith("<");
      const ends = i === all.length - 1 || all[i + 1].startsWith("<");
      const [marks, text] = [part.slice(0, part.indexOf("|")), part.slice(part.indexOf("|") + 1)];
      const kept = ends ? (starts ? text.trim() : text.trimEnd()) : starts ? text.trimStart() : text;
      return kept ? `${marks}|${kept}` : "";
    })
    .filter((part) => part && part !== "<p>" && part !== "</p>");
}

// ---- The editor's document as HTML -----------------------------------------

const esc = (text: unknown): string =>
  String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const titled = (title: unknown): string => (title ? ` title="${esc(title)}"` : "");
const BLOCKS: Record<string, string> = {
  paragraph: "p",
  blockquote: "blockquote",
  bulletList: "ul",
  taskList: "ul",
  listItem: "li",
  table: "table",
  tableRow: "tr",
};
const MARKS: Record<string, string> = { bold: "strong", italic: "em", strike: "del", code: "code" };

function around(html: string, mark: Mark): string {
  if (mark.type.name === "link") return `<a href="${esc(mark.attrs.href)}"${titled(mark.attrs.title)}>${html}</a>`;
  const tag = MARKS[mark.type.name];
  return tag ? `<${tag}>${html}</${tag}>` : html;
}

/** A text with the links the editor draws on it (bare-links.ts). */
function withLinks(text: string): string {
  let out = "";
  let at = 0;
  for (const { from, to, url } of addressesIn(text)) {
    out += `${esc(text.slice(at, from))}<a href="${esc(url)}">${esc(text.slice(from, to))}</a>`;
    at = to;
  }
  return out + esc(text.slice(at));
}

function editorHtml(node: Node): string {
  let inside = "";
  node.forEach((child) => (inside += editorHtml(child)));
  const { attrs } = node;
  const marked = (html: string): string => node.marks.reduceRight(around, html);
  switch (node.type.name) {
    case "doc":
      return inside;
    case "text":
      return marked(node.marks.some((m) => m.type.name === "link" || m.type.name === "code") ? esc(node.text) : withLinks(node.text!));
    case "hardBreak":
      return marked("<br>");
    case "image":
      return marked(`<img src="${esc(attrs.src)}" alt="${esc(attrs.alt ?? "")}"${titled(attrs.title)}>`);
    case "horizontalRule":
      return "<hr>";
    case "heading":
      return `<h${attrs.level}>${inside}</h${attrs.level}>`;
    case "codeBlock": {
      const language = String(attrs.language ?? "").trim().split(/\s/)[0];
      return `<pre><code${language ? ` class="language-${esc(language)}"` : ""}>${esc(node.textContent)}${node.textContent && "\n"}</code></pre>`;
    }
    case "orderedList":
      return `<ol${attrs.start === 1 ? "" : ` start="${attrs.start}"`}>${inside}</ol>`;
    case "taskItem":
      return `<li>${inside.replace("<p>", `<p><input${attrs.checked ? " checked" : ""}> `)}</li>`;
    case "tableHeader":
    case "tableCell": {
      const tag = node.type.name === "tableHeader" ? "th" : "td";
      return `<${tag}${attrs.align ? ` align="${attrs.align}"` : ""}>${inside}</${tag}>`;
    }
    default: {
      const tag = BLOCKS[node.type.name];
      if (!tag) throw new Error(`no HTML for ${node.type.name}`);
      return `<${tag}>${inside}</${tag}>`;
    }
  }
}

// ---- The examples ----------------------------------------------------------

/** Markbase shows HTML in a document as text, on every surface, for safety. */
const withHtml = MarkdownIt("commonmark", { html: true });
const withoutHtml = MarkdownIt("commonmark", { html: false });
const isRawHtml = (markdown: string): boolean => withHtml.render(markdown) !== withoutHtml.render(markdown);

/** A published page's curly quotes and dashes, as they were typed. */
const straight = (part: string): string =>
  part.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/—/g, "---").replace(/–/g, "--").replace(/…/g, "...");

interface Surface {
  html: (markdown: string) => string;
  /** The examples that read another way than the spec, and why. One that starts to pass has to leave. */
  known: Record<string, Record<number, string>>;
}

const LINKED = "an address on its own is a link, as on GitHub";
const UNREAL = "an email is linked only at a domain that can exist";
const ADDRESSES = {
  625: "an address ends at a bracket without its pair",
  626: "`&hl;` at the end of an address is part of it",
  629: UNREAL,
  630: UNREAL,
  631: UNREAL,
};
const LANGUAGE = "a code block's language is kept as typed, escapes and all";

const SURFACES: Record<string, Surface> = {
  "the editor": {
    html: (markdown) => editorHtml(markdownToDoc(markdown)),
    known: {
      CommonMark: { 24: LANGUAGE, 34: LANGUAGE, 39: "`&#10;` shows nothing", 602: LINKED, 608: LINKED, 611: LINKED, 612: LINKED },
      GFM: ADDRESSES,
    },
  },
  "a published page": {
    html: markdownToHtml,
    known: { CommonMark: { 602: LINKED, 608: LINKED, 611: LINKED, 612: LINKED }, GFM: ADDRESSES },
  },
};

for (const [surface, { html, known }] of Object.entries(SURFACES)) {
  for (const [suite, examples] of Object.entries({ CommonMark: commonmark, GFM: gfm })) {
    describe(`${suite}: ${surface} shows what the spec says`, () => {
      for (const example of examples) {
        if (isRawHtml(example.markdown)) continue;
        const why = known[suite][example.example];
        it(`${example.example} (${example.section})${why ? `, known: ${why}` : ""}`, () => {
          const got = shown(html(example.markdown)).map(straight);
          const want = shown(example.html).map(straight);
          if (why) expect(got).not.toEqual(want);
          else expect(got, JSON.stringify(example.markdown)).toEqual(want);
        });
      }
    });
  }
}
