// A citation: a link to a document followed by the exact words it rests on,
// `[GPU machines](infra/gpus.md): "eval host: H200"`. Agent memory (Markdream's
// dream) writes every line this way, so a reader can check a line against its
// source. People read the link; the quote is for checking. The editor and the
// published page draw the source as a small link and keep the quote for its tooltip,
// and both ask this module where a citation's quotes are.
//
// The syntax is Markdream's: after the link, an optional colon, then one quote in
// straight double quotes with no line break. Further quotes may follow, each
// after a comma or a space: `: "first", "second"`.

/** The quotes after a link, and how many characters of the text they take. */
export interface CitationQuotes {
  /** Characters from the start of the text through the closing quote of the last quote. */
  length: number;
  quotes: string[];
}

const FIRST = /^\s*:?\s*"([^"\n]+)"/;
const MORE = /^\s*,?\s*"([^"\n]+)"/;

/**
 * The quotes that make a link a citation, read from the text right after the
 * link, or null when the text does not start with one.
 */
export function citationQuotesAt(text: string): CitationQuotes | null {
  const first = FIRST.exec(text);
  if (!first) return null;
  const quotes = [first[1]];
  let length = first[0].length;
  for (let more = MORE.exec(text.slice(length)); more; more = MORE.exec(text.slice(length))) {
    quotes.push(more[1]);
    length += more[0].length;
  }
  return { length, quotes };
}

/**
 * Whether a link can be a citation: it points into the vault (a path or a
 * document id), not at a web page or another scheme. A quote after a link to a
 * website is ordinary prose.
 */
export function isCitationTarget(href: string): boolean {
  return href.trim() !== "" && !/^[a-z][a-z0-9+.-]*:/i.test(href.trim()) && !href.startsWith("#");
}

/** The tooltip a citation shows: its quotes, each in quotation marks, one per line. */
export function citationTitle(quotes: readonly string[]): string {
  return quotes.map((q) => `“${q}”`).join("\n");
}
