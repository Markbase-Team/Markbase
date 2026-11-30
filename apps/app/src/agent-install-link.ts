// Which app links the desktop may hand to macOS.
//
// The window lets only web addresses (and file:// links to this Mac) out:
// any other scheme a page asks for is dropped, so a page cannot make the app
// launch whatever handler a URL names. Two exceptions, matched exactly: the
// MCP install links of Cursor and VS Code, which the Connect an agent buttons
// open. Each opens the agent's own install prompt, which the person confirms
// there.

const AGENT_INSTALL_PREFIXES = [
  "cursor://anysphere.cursor-deeplink/mcp/install?",
  "vscode:mcp/install?",
] as const;

export function isAgentInstallLink(url: string): boolean {
  return AGENT_INSTALL_PREFIXES.some((prefix) => url.startsWith(prefix));
}
