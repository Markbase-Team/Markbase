import type MarkdownIt from "markdown-it";
import { embedSize, wikiEmbedAt } from "./media";

// Obsidian's `![[diagram.png]]` and `![[diagram.png|300]]`, read by markdown-it.
//
// One rule for both readers of a document's markdown: the editor's parser
// (markdown.ts, which turns it into an image node) and the published page
// (html.ts, which draws it). The token keeps what follows the `|` as written,
// so the editor writes the embed back exactly and the file stays an Obsidian
// note. Only a picture or a video becomes one (`isEmbedTarget`): `![[Other note]]`
// stays text.

/** The token's `meta`: the embed's `|…` as written, "" when there is none. */
export interface WikiEmbedMeta {
  embed: string;
}

export const WIKI_EMBED_TOKEN = "wiki_embed";

export function wikiEmbedPlugin(md: MarkdownIt): void {
  md.inline.ruler.before("image", WIKI_EMBED_TOKEN, (state, silent) => {
    const found = wikiEmbedAt(state.src, state.pos);
    // The same refusal a link or an image gets: `javascript:` and the like.
    if (!found || !state.md.validateLink(found.target)) return false;
    if (!silent) {
      const token = state.push(WIKI_EMBED_TOKEN, "img", 0);
      const { alt, width, height } = embedSize(found.embed);
      token.attrSet("src", found.target);
      if (width) token.attrSet("width", String(width));
      if (height) token.attrSet("height", String(height));
      token.content = alt ?? "";
      const meta: WikiEmbedMeta = { embed: found.embed };
      token.meta = meta;
    }
    state.pos = found.end;
    return true;
  });
}
