import MarkdownIt from "markdown-it";
import type StateInline from "markdown-it/lib/rules_inline/state_inline.mjs";
import type Token from "markdown-it/lib/token.mjs";
import cjkFriendly from "markdown-it-cjk-friendly";

// What Markbase reads beyond CommonMark and GFM, for both readers of a
// document's markdown: the editor's parser (markdown.ts) and the published page
// (html.ts). One plugin, so the two cannot disagree about a document.

/** `[^1]:` at the start of a line: a footnote, not the address of a link named `^1`. */
const FOOTNOTE_DEFINITION = /^\[\^[^\]\s]+\]:/;

/**
 * The box an item of a to-do list opens with. An empty one has nothing after it:
 * markdown-it takes the space off `- [ ] `, so the text is exactly `[ ]`.
 */
export const TASK_RE = /^\[([ xX])\](\s+|$)/;

/**
 * Which bare addresses are links: `https://…`, `www.…` and an email, as on
 * GitHub. Left to guess, linkify-it takes any word that ends like a domain, so
 * README.md became a link to a website in Moldova.
 */
function linkOnlyAddresses({ linkify }: MarkdownIt): void {
  linkify.set({ fuzzyLink: false });
  linkify.add("www.", {
    validate: (text, pos, self) => {
      const { src_domain, src_domain_root, src_port, src_host_terminator, src_path } = self.re as unknown as Record<string, string>;
      const host = new RegExp(`^(?:(?:${src_domain})\\.)*${src_domain_root}${src_port}${src_host_terminator}${src_path}`, "i");
      return host.exec(text.slice(pos))?.[0].length ?? 0;
    },
    normalize: (match) => {
      match.url = `http://${match.url}`;
    },
  });
}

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

const UNDERLINE_OPEN = /^<u>/i;
const UNDERLINE_CLOSE = /^<\/u>/i;

/**
 * `<u>words</u>`: markdown has no underline, and this is how Obsidian and others
 * write one. The only tag read, and only bare and with its pair; any other HTML
 * stays the text it is.
 */
function underline(state: StateInline, silent: boolean): boolean {
  const { pos: start, posMax } = state;
  const at = (pattern: RegExp) => pattern.test(state.src.slice(state.pos, state.pos + 4));
  if (!at(UNDERLINE_OPEN)) return false;
  const from = start + 3;
  state.pos = from;
  // Token by token, so that a `</u>` in code, or in a link's words, is not the pair.
  while (state.pos < posMax && !at(UNDERLINE_CLOSE)) state.md.inline.skipToken(state);
  const to = state.pos;
  state.pos = start;
  if (to + 4 > posMax || to === from) return false;
  if (!silent) {
    state.push("u_open", "u", 1);
    state.pos = from;
    state.posMax = to;
    state.md.inline.tokenize(state);
    state.push("u_close", "u", -1);
    state.posMax = posMax;
  }
  state.pos = to + 4;
  return true;
}

export function markbaseRules(md: MarkdownIt): void {
  // `**注意：**世界` is bold. CommonMark decides what `**` opens and closes by the
  // spaces around it, which Chinese and Japanese do not write.
  md.use(cjkFriendly);
  linkOnlyAddresses(md);
  md.inline.ruler.before("autolink", "underline", underline);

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

const { linkify } = new MarkdownIt().use(markbaseRules);

/** The bare addresses in a text, as a published page links them. */
export function addressesIn(text: string): Array<{ from: number; to: number; url: string }> {
  return (linkify.match(text) ?? []).map((m) => ({ from: m.index, to: m.lastIndex, url: m.url }));
}
