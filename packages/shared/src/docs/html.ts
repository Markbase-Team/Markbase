import MarkdownIt from "markdown-it";
import markdownItMark from "markdown-it-mark";
import { isVideoSrc, videoPlayerAttrs } from "./media";
import { WIKI_EMBED_TOKEN, wikiEmbedPlugin } from "./wiki-embed";

// Lightweight markdown → HTML for the public published page. No tiptap here, so
// server pages can import it cheaply. html:false blocks raw embedded HTML; the
// default preset gives GFM tables + strikethrough; linkify auto-links URLs.
const md = MarkdownIt({ html: false, linkify: true, typographer: true })
  .use(markdownItMark)
  .use(wikiEmbedPlugin);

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
    return `<pre class="mermaid-source">${md.utils.escapeHtml(token.content)}</pre>\n`;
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
  const esc = md.utils.escapeHtml;
  const attrs = videoPlayerAttrs({ src, alt: token.content, title: token.attrGet("title") })
    .map(([name, value]) => (value === true ? name : `${name}="${esc(value)}"`))
    .join(" ");
  return `<video ${attrs}></video>`;
};

// Obsidian's `![[diagram.png|300]]`: a picture (or a player) at its size.
md.renderer.rules[WIKI_EMBED_TOKEN] = (tokens, idx) => {
  const token = tokens[idx];
  const esc = md.utils.escapeHtml;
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

export function markdownToHtml(markdown: string): string {
  return md.render(markdown ?? "");
}

// A plain-text excerpt for <meta description> / OG (strip markdown, collapse ws).
export function excerpt(markdown: string, max = 155): string {
  const text = (markdown ?? "")
    .replace(/```[\s\S]*?```/g, "") // fenced code
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // images
    .replace(/!\[\[[^\]\n]*\]\]/g, "") // Obsidian embeds
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // links → their text
    .replace(/[#>*_`~]+/g, " ") // md punctuation
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
