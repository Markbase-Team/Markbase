import MarkdownIt from "markdown-it";
import markdownItMark from "markdown-it-mark";
import type Token from "markdown-it/lib/token.mjs";
import { wikiLinksIn } from "./doc-links";
import { isVideoSrc, videoPlayerAttrs } from "./media";
import { citationQuotesAt, citationTitle, isCitationTarget } from "./citations";
import { markbaseRules, TASK_RE } from "./markdown-rules";
import { WIKI_EMBED_TOKEN, wikiEmbedPlugin } from "./wiki-embed";

// Lightweight markdown → HTML for the public published page. No tiptap here, so
// server pages can import it cheaply. html:false blocks raw embedded HTML; the
// default preset gives GFM tables + strikethrough; linkify auto-links URLs.
const md = MarkdownIt({ html: false, linkify: true, typographer: true })
  .use(markdownItMark)
  .use(wikiEmbedPlugin)
  .use(markbaseRules);

/** Text, safe to put in HTML or in a quoted attribute. */
export const escapeHtml: (text: string) => string = md.utils.escapeHtml;

// A ```mermaid fence becomes a placeholder carrying its source, for the client to
// draw. It cannot be drawn here: mermaid measures text to lay a diagram out, so
// it needs a DOM, and a server component has none. Emitting the source in a
// recognisable element keeps this function pure string work and leaves the page
// readable — the diagram's text is present — if the script never runs.
const fence = md.renderer.rules.fence;
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  if ((token.info ?? "").trim().toLowerCase() === "mermaid") {
    // Escaped: this is published content, and it lands in innerHTML.
    return `<pre class="mermaid-source">${escapeHtml(token.content)}</pre>\n`;
  }
  return fence
    ? fence(tokens, idx, options, env, self)
    : self.renderToken(tokens, idx, options);
};

// `![clip](assets/clip.mp4)` is a video (Obsidian embeds it by the extension),
// drawn as a player, as the editor draws it. Emitted by the renderer because
// raw HTML is off. The src goes to the route that redirects to the file.
// markdown-it always ships an image rule; it is what every non-video keeps.
const image = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  // markdown-it sets src on every image token, an empty target included.
  const src = token.attrGet("src") as string;
  if (!isVideoSrc(src)) {
    return image(tokens, idx, options, env, self);
  }
  const esc = escapeHtml;
  const attrs = videoPlayerAttrs({ src, alt: token.content, title: token.attrGet("title") })
    .map(([name, value]) => (value === true ? name : `${name}="${esc(value)}"`))
    .join(" ");
  return `<video ${attrs}></video>`;
};

// A citation, `[GPU machines](infra/gpus.md): "eval host: H200"`, drawn as the
// editor draws it: the source a small link (class `citation-chip`, styled by tiptap.css) with the quote as
// its title, the quote itself wrapped to be hidden. Run before typographer, so the
// quotes are still straight when they are found.
const visible = (t: Token) => (t.type === "text" || t.type === "text_special" || t.type === "code_inline" ? t.content : t.type === "softbreak" ? "\n" : "");
md.core.ruler.after("linkify", "citation", (state) => {
  for (const block of state.tokens) {
    const kids = block.type === "inline" ? block.children : null;
    if (!kids) continue;
    for (let i = 0; i < kids.length; i++) {
      // markdown-it sets href on every link_open.
      if (kids[i].type !== "link_open" || !isCitationTarget(kids[i].attrGet("href") as string)) continue;
      let close = i + 1;
      while (close < kids.length && kids[close].type !== "link_close") close++;
      // What follows the link, as it reads, and where each token starts in it.
      let after = "";
      const starts: number[] = [];
      for (let k = close + 1; k < kids.length; k++) {
        starts.push(after.length);
        after += visible(kids[k]);
      }
      const found = citationQuotesAt(after);
      if (!found) continue;
      // The token the last quote ends in, and how far into it.
      let last = 0;
      while (last + 1 < starts.length && starts[last + 1] < found.length) last++;
      const end = close + 1 + last;
      const cut = found.length - starts[last];
      // A quote that closes inside code is not one this page can cut out.
      if (cut < kids[end].content.length && kids[end].type !== "text") continue;
      if (cut < kids[end].content.length) {
        const rest = new state.Token("text", "", 0);
        rest.content = kids[end].content.slice(cut);
        kids[end].content = kids[end].content.slice(0, cut);
        kids.splice(end + 1, 0, rest);
      }
      const open = new state.Token("citation_quote_open", "span", 1);
      open.attrSet("class", "citation-quote");
      kids.splice(end + 1, 0, new state.Token("citation_quote_close", "span", -1));
      kids.splice(close + 1, 0, open);
      kids[i].attrJoin("class", "citation-chip");
      kids[i].attrSet("title", citationTitle(found.quotes));
      i = end + 2;
    }
  }
});
// `- [x] done`: a box, as the editor draws it. Before text_join, while the
// bracket of `\[ ]`, which its author escaped, is still a token of its own.
md.core.ruler.before("text_join", "task_box", (state) => {
  state.tokens.forEach((item, i) => {
    const text = state.tokens[i + 2]?.children?.[0];
    if (item.type !== "list_item_open" || state.tokens[i + 1].type !== "paragraph_open" || text?.type !== "text") return;
    const found = TASK_RE.exec(text.content);
    if (!found) return;
    text.content = text.content.slice(found[0].length);
    const box = new state.Token("task_box", "input", 0);
    box.meta = { checked: found[1] !== " " };
    state.tokens[i + 2].children!.unshift(box);
    item.attrJoin("class", "task-item");
  });
});
md.renderer.rules.task_box = (tokens, idx) =>
  `<input type="checkbox" disabled${(tokens[idx].meta as { checked: boolean }).checked ? " checked" : ""}> `;

// Obsidian's `![[diagram.png|300]]`: a picture (or a player) at its size.
md.renderer.rules[WIKI_EMBED_TOKEN] = (tokens, idx) => {
  const token = tokens[idx];
  const esc = escapeHtml;
  const src = token.attrGet("src") as string;
  const width = Number(token.attrGet("width")) || null;
  const height = Number(token.attrGet("height")) || null;
  const video = isVideoSrc(src);
  const attrs: Array<[string, string | true]> = video
    ? videoPlayerAttrs({ src, alt: token.content, width, height })
    : [["src", src], ["alt", token.content]];
  if (!video && width) attrs.push(["width", String(width)]);
  if (!video && height) attrs.push(["height", String(height)]);
  const html = attrs.map(([name, value]) => (value === true ? name : `${name}="${esc(value)}"`)).join(" ");
  return video ? `<video ${html}></video>` : `<img ${html}>`;
};

/** Where a `[[wiki link]]` leads for whoever reads the page, or null when they cannot open it. */
export type PageLinks = (target: string) => { title: string; href: string } | null;

// `[[launch-plan]]`: a link with the page's title, or, where the reader cannot
// open it, the words alone. Before typographer, which would rewrite a name.
md.core.ruler.after("linkify", "wiki_link", (state) => {
  const links = (state.env as { links?: PageLinks }).links;
  // Without them the text is plain markdown, where [[these]] are only brackets.
  if (!links) return;
  for (const block of state.tokens) {
    if (block.type !== "inline") continue;
    block.children = block.children!.flatMap((token) => {
      const hits = token.type === "text" ? wikiLinksIn(token.content) : [];
      if (!hits.length) return [token];
      const out: Token[] = [];
      const text = (content: string) => {
        if (!content) return;
        const t = new state.Token("text", "", 0);
        t.content = content;
        out.push(t);
      };
      let at = 0;
      for (const hit of hits) {
        text(token.content.slice(at, hit.index));
        at = hit.index + hit.length;
        const page = links(hit.target);
        const open = new state.Token("link_open", "a", 1);
        if (page) {
          open.attrSet("href", page.href);
          open.attrSet("class", "wikilink");
          out.push(open);
        }
        text(hit.label ?? page?.title ?? hit.target);
        if (page) out.push(new state.Token("link_close", "a", -1));
      }
      text(token.content.slice(at));
      return out;
    });
  }
});

export function markdownToHtml(markdown: string, links?: PageLinks): string {
  return md.render(markdown ?? "", { links });
}

// A plain-text excerpt for <meta description> / OG (strip markdown, collapse ws).
export function excerpt(markdown: string, max = 155): string {
  const text = (markdown ?? "")
    .replace(/```[\s\S]*?```/g, "") // fenced code
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // images
    .replace(/!\[\[[^\]\n]*\]\]/g, "") // Obsidian embeds
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // links → their text
    .replace(/<\/?u>/gi, "") // underline
    .replace(/[#>*_`~]+/g, " ") // md punctuation
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
