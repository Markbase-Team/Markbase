// The comparison posts, for the visitor weighing Markbase against a tool they
// already use. The landing page links them under the agents and from a FAQ
// answer, and both footers carry them as a Compare column, so every page can
// reach them. They are linked, never set out as a table outside the posts: the
// posts carry the dated facts.

export interface Comparison {
  /** The link's text: "Markbase vs Notion". */
  name: string;
  /** The post's path. */
  href: string;
}

export const COMPARISONS: Comparison[] = [
  { name: "Markbase vs Notion", href: "/blog/markbase-vs-notion" },
  { name: "Markbase vs Obsidian", href: "/blog/markbase-vs-obsidian" },
  { name: "Markbase vs OpenKnowledge", href: "/blog/markbase-vs-openknowledge" },
];

/** The comparisons as a footer column's [label, href] pairs. */
export function comparisonLinks(): [string, string][] {
  return COMPARISONS.map(({ name, href }) => [name, href]);
}
