import { mkdtempSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentLogos } from "../src/vite-agent-logos";

describe("agentLogos", () => {
  it("copies the logo files into the renderer build, leaving the README", () => {
    const root = mkdtempSync(join(tmpdir(), "logos-"));
    const from = join(root, "public", "agent-logos");
    const to = join(root, "dist", "renderer", "agent-logos");
    mkdirSync(from, { recursive: true });
    writeFileSync(join(from, "codex.svg"), "<svg/>");
    writeFileSync(join(from, "README.md"), "# where these came from");

    const plugin = agentLogos(from, to);
    expect(plugin.name).toBe("markbase-agent-logos");
    expect(plugin.apply).toBe("build");
    (plugin.closeBundle as () => void)();

    expect(readdirSync(to)).toEqual(["codex.svg"]);
  });
});
