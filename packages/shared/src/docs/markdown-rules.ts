import type MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import cjkFriendly from "markdown-it-cjk-friendly";

// What Markbase reads beyond CommonMark and GFM, for both readers of a
// document's markdown: the editor's parser (markdown.ts) and the published page
// (html.ts). One plugin, so the two cannot disagree about a document.

/** `[^1]:` at the start of a line: a footnote, not the address of a link named `^1`. */
const FOOTNOTE_DEFINITION = /^\[\^[^\]\s]+\]:/;

const BREAK_TAG = /<br\s*\/?>/i;

/** A cell's text with each `<br>` a line break, the only way to write one in a table. */
function withBreaks(children: Token[], TokenClass: new (type: string, tag: string, nesting: 0) => Token): Token[] {
  return children.flatMap((tok) => {
    if (tok.type !== "text" || !BREAK_TAG.test(tok.content)) return [tok];
    return tok.content.split(BREAK_TAG).flatMap((part, i) => {
      const text = new TokenClass("text", "", 0);
      text.content = part;
      return [...(i > 0 ? [new TokenClass("hardbreak", "br", 0)] : []), ...(part ? [text] : [])];
    });
  });
}

export function markbaseRules(md: MarkdownIt): void {
  // `**注意：**世界` is bold. CommonMark decides what `**` opens and closes by the
  // spaces around it, which Chinese and Japanese do not write.
  md.use(cjkFriendly);

  // CommonMark reads `[^1]: https://example.com` as a link's address and takes
  // the line out of the document, so saving deleted the footnote. It is a
  // paragraph, which is what the last block rule makes of any line.
  md.block.ruler.before("reference", "footnote_definition", (state, line, end, silent) => {
    const text = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
    if (!FOOTNOTE_DEFINITION.test(text)) return false;
    const paragraph = state.md.block.ruler.getRules("").at(-1)!;
    return paragraph(state, line, end, silent);
  });

  md.core.ruler.push("table_breaks", (state) => {
    let inCell = false;
    for (const tok of state.tokens) {
      if (tok.type === "th_open" || tok.type === "td_open") inCell = true;
      else if (tok.type === "th_close" || tok.type === "td_close") inCell = false;
      else if (inCell && tok.children) tok.children = withBreaks(tok.children, state.Token);
    }
  });
}
