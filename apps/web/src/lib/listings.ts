/**
 * Directories that list Markbase. The footer links each one, and some ask
 * for that link back before they list a tool (awesome-remote-mcp-servers
 * wants the Glama page linked from markbase.so).
 */
export const MARKDOWNLIST_URL = "https://markdownlist.com/tools/markbase";
export const GLAMA_URL = "https://glama.ai/mcp/connectors/so.markbase/markbase";

export const LISTINGS: [label: string, href: string][] = [
  ["MarkdownList", MARKDOWNLIST_URL],
  ["Glama", GLAMA_URL],
];

/** What goes before item i of n in "A, B and C": nothing, a comma or "and". */
export function joinerBefore(i: number, n: number): string {
  if (i === 0) return "";
  return i === n - 1 ? " and " : ", ";
}
