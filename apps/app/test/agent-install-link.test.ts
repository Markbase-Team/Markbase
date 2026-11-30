import { describe, expect, it } from "vitest";
import { isAgentInstallLink } from "../src/agent-install-link";
import { cursorInstallLink, vscodeInstallLink } from "@markbase/shared/connect-links";

describe("isAgentInstallLink", () => {
  it("lets out the Cursor and VS Code MCP install links the connect buttons build", () => {
    expect(isAgentInstallLink(cursorInstallLink("https://markbase.so/mcp"))).toBe(true);
    expect(isAgentInstallLink(vscodeInstallLink("https://markbase.so/mcp"))).toBe(true);
  });

  it("refuses every other app link", () => {
    for (const url of [
      "cursor://anysphere.cursor-deeplink/other?x=1",
      "vscode://file/etc/passwd",
      "vscode:extension/evil",
      "mailto:a@example.com",
      "x-apple.systempreferences:",
      "javascript:alert(1)",
    ]) {
      expect(isAgentInstallLink(url), url).toBe(false);
    }
  });
});
