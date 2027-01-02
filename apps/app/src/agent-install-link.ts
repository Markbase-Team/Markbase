// Which app links the desktop may hand to macOS.
//
// The window lets only web addresses (and file:// links to this Mac) out:
// any other scheme a page asks for is dropped, so a page cannot make the app
// launch whatever handler a URL names. The exceptions, matched exactly: the
// MCP install links of Cursor and VS Code, which the Connect an agent buttons
// open, and Grok Bot's link that writes a message in its app, which its Connect
// window opens. The person confirms each in that app: nothing is installed or
// sent by the link.

import { GROK_BOT_PROMPT } from "@markbase/shared/grok-bot";

const AGENT_INSTALL_PREFIXES = [
  "cursor://anysphere.cursor-deeplink/mcp/install?",
  "vscode:mcp/install?",
  GROK_BOT_PROMPT,
] as const;

export function isAgentInstallLink(url: string): boolean {
  return AGENT_INSTALL_PREFIXES.some((prefix) => url.startsWith(prefix));
}
