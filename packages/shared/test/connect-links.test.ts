import { describe, expect, it } from "vitest";
import {
  agentOfKey,
  CHATGPT_APPS_URL,
  chatgptSteps,
  claudeCodeCommand,
  chatgptPromptLink,
  codexAsk,
  codexCommand,
  codexPromptLink,
  codexStartCommand,
  optionsFor,
  isAgentId,
  AGENT_IDS,
  FIRST_PROMPT,
  connectOptions,
  cursorConfigEntry,
  cursorInstallLink,
  vscodeAddCommand,
  vscodeInstallLink,
} from "../src/connect-links";

const URL_ = "https://markbase.so/mcp";

describe("connect links", () => {
  it("builds Cursor's install link with the server config as base64", () => {
    const link = new URL(cursorInstallLink(URL_));
    expect(link.protocol).toBe("cursor:");
    expect(link.pathname).toBe("/mcp/install");
    expect(link.searchParams.get("name")).toBe("markbase-docs");
    expect(JSON.parse(atob(link.searchParams.get("config") ?? ""))).toEqual({ url: URL_ });
  });

  it("builds VS Code's install link with the server as JSON", () => {
    const link = vscodeInstallLink(URL_);
    expect(link.startsWith("vscode:mcp/install?")).toBe(true);
    expect(JSON.parse(decodeURIComponent(link.slice("vscode:mcp/install?".length)))).toEqual({
      name: "markbase-docs",
      type: "http",
      url: URL_,
    });
  });

  it("writes the commands for the CLIs", () => {
    expect(claudeCodeCommand(URL_)).toBe("claude mcp add --transport http markbase-docs https://markbase.so/mcp");
    expect(codexCommand(URL_)).toBe("codex mcp add markbase-docs --url https://markbase.so/mcp");
  });

  it("Codex: one command that also opens the sign-in, and a request Codex can run itself", () => {
    const codex = connectOptions(URL_).find((o) => o.id === "codex")!;
    expect(codex.after).not.toMatch(/codex mcp login/);
    expect(codex.next).toBe("Run it in your terminal and approve the sign-in. Codex then starts on your PRD. No sign-in? Update Codex and run it again.");
    expect(codex.copy).toBe(codexStartCommand(URL_));
    expect(codexStartCommand(URL_)).toBe(`codex mcp add markbase-docs --url https://markbase.so/mcp && codex "${FIRST_PROMPT}"`);
    expect(codex.ask).toBe(codexAsk(URL_));
    expect(codexAsk(URL_)).toBe("Add Markbase: run codex mcp add markbase-docs --url https://markbase.so/mcp and open the sign-in link it prints.");
    expect(connectOptions(URL_).filter((o) => o.ask).map((o) => o.id)).toEqual(["codex"]);
  });

  it("ends every connect at a first prompt that writes a PRD in the vault", () => {
    expect(FIRST_PROMPT).toMatch(/PRD/);
    expect(FIRST_PROMPT).toMatch(/Markbase vault/);
    const chatgpt = connectOptions(URL_).find((o) => o.id === "chatgpt")!;
    expect(chatgpt.steps?.at(-1)).toBe("Start a new chat, type @, pick Markbase, and send the prompt below.");
  });

  it("knows the agents by id", () => {
    expect(AGENT_IDS).toEqual(connectOptions(URL_).map((o) => o.id).sort((a, b) => AGENT_IDS.indexOf(a) - AGENT_IDS.indexOf(b)));
    expect(isAgentId("codex")).toBe(true);
    expect(isAgentId("gemini")).toBe(false);
    expect(isAgentId(null)).toBe(false);
    expect(isAgentId(undefined)).toBe(false);
  });

  it("leaves ChatGPT out on a phone until it is in ChatGPT's directory, unless already connected", () => {
    const all = connectOptions(URL_);
    expect(all.filter((o) => o.computerOnly).map((o) => o.id)).toEqual(["chatgpt"]);
    expect(optionsFor(all, { phone: false })).toEqual(all);
    expect(optionsFor(all, { phone: true }).map((o) => o.id)).not.toContain("chatgpt");
    expect(optionsFor(all, { phone: true }).length).toBe(all.length - 1);
    expect(optionsFor(all, { phone: true, connected: (id) => id === "chatgpt" })).toEqual(all);
  });

  it("opens ChatGPT and Codex on a new chat with the prompt typed, not sent", () => {
    expect(chatgptPromptLink("a b")).toBe("https://chatgpt.com/?prompt=a%20b");
    expect(codexPromptLink("a b")).toBe("codex://new?prompt=a%20b");
    const links = Object.fromEntries(connectOptions(URL_).map((o) => [o.id, o.promptLink]));
    expect(links.chatgpt).toBe(chatgptPromptLink(FIRST_PROMPT));
    expect(links.codex).toBe(codexPromptLink(FIRST_PROMPT));
    expect(connectOptions(URL_).filter((o) => o.promptLink).map((o) => o.id)).toEqual(["chatgpt", "codex"]);
  });

  it("uses the instance's own address, and carries no key", () => {
    const options = connectOptions("https://docs.example.com/mcp");
    expect(options.map((o) => o.id)).toEqual(["claude", "chatgpt", "claude-code", "codex", "cursor", "vscode"]);
    for (const o of options) {
      const said = decodeURIComponent(`${o.href ?? ""} ${o.copy ?? ""}`);
      expect(said).not.toMatch(/jsk_|Bearer/);
    }
    expect(options.find((o) => o.id === "claude")?.copy).toBe("https://docs.example.com/mcp");
    expect(options.find((o) => o.id === "codex")?.copy).toContain("https://docs.example.com/mcp");
  });

  it("gives each app link a way to do it by hand", () => {
    expect(JSON.parse(cursorConfigEntry(URL_))).toEqual({ mcpServers: { "markbase-docs": { url: URL_ } } });
    const cmd = vscodeAddCommand(URL_);
    expect(cmd.startsWith("code --add-mcp '")).toBe(true);
    expect(JSON.parse(cmd.slice("code --add-mcp '".length, -1))).toEqual({ name: "markbase-docs", type: "http", url: URL_ });
    for (const o of connectOptions(URL_).filter((o) => o.kind === "link")) {
      expect(o.fallback?.text).toContain(URL_);
      expect(o.fallback?.getApp).toMatch(/^https:\/\//);
      expect(o.after).not.toMatch(/ opens and/);
    }
  });

  it("walks VS Code users through Install, the sign-in and Copilot, on the instance's own host", () => {
    const vscode = connectOptions("https://docs.example.com/mcp").find((o) => o.id === "vscode")!;
    const steps = vscode.steps ?? [];
    expect(steps).toHaveLength(3);
    expect(steps[0]).toContain("Click Install");
    expect(steps[0]).toContain("docs.example.com");
    expect(steps[1]).toContain("GitHub");
    expect(steps[2]).toContain("pick Agent");
    // VS Code starts the server itself now: no step sends anyone to MCP: List Servers.
    expect(JSON.stringify(vscode)).not.toMatch(/List Servers|Start Server/);
  });

  it("sends Claude to the directory listing on markbase.so, and to a custom connector elsewhere", () => {
    const hosted = connectOptions(URL_).find((o) => o.id === "claude");
    expect(hosted?.kind).toBe("page");
    expect(hosted?.href).toBe("https://claude.ai/plugins/id/plugin_01FsFmEim5BcogisbMdc24DK?via=directory");
    expect(hosted?.copy).toBeUndefined();
    expect(hosted?.fallback?.text).toBe(URL_);
    const own = connectOptions("https://docs.example.com/mcp").find((o) => o.id === "claude");
    expect(own?.kind).toBe("paste");
    expect(own?.href).toBe("https://claude.ai/customize/connectors");
    expect(own?.next).toBe("In Claude, choose Add, then Add custom connector, and paste it.");
  });

  it("sends Claude Code to the same listing on markbase.so, with the command as the other way, and to the command elsewhere", () => {
    const hosted = connectOptions(URL_).find((o) => o.id === "claude-code");
    expect(hosted).toMatchObject({ kind: "page", href: "https://claude.ai/plugins/id/plugin_01FsFmEim5BcogisbMdc24DK?via=directory" });
    expect(hosted?.copy).toBeUndefined();
    expect(hosted?.fallback?.text).toBe(claudeCodeCommand(URL_));
    const own = connectOptions("https://docs.example.com/mcp").find((o) => o.id === "claude-code");
    expect(own).toMatchObject({ kind: "command", copy: claudeCodeCommand("https://docs.example.com/mcp") });
  });

  it("has ChatGPT paste the instance's address into a custom app, with the steps to get there", () => {
    const chatgpt = connectOptions("https://docs.example.com/mcp").find((o) => o.id === "chatgpt");
    expect(chatgpt).toMatchObject({ kind: "paste", href: CHATGPT_APPS_URL, copy: "https://docs.example.com/mcp" });
    expect(chatgpt?.steps).toEqual(chatgptSteps("https://docs.example.com/mcp"));
    expect(chatgpt?.steps?.join(" ")).toContain("Add custom MCP server");
    expect(chatgpt?.steps?.join(" ")).toContain("https://docs.example.com/mcp");
  });
});

describe("agentOfKey", () => {
  it("goes by the provider a key's first call stamped", () => {
    expect(agentOfKey({ name: "markbase CLI · 2026-11-01", provider: "claude_code" })).toBe("claude-code");
    expect(agentOfKey({ name: "x", provider: "claude_desktop" })).toBe("claude");
    expect(agentOfKey({ name: "x", provider: "codex" })).toBe("codex");
    expect(agentOfKey({ name: "x", provider: "cursor" })).toBe("cursor");
  });

  it("goes by the client's name before that, and for agents with no provider", () => {
    const of = (name: string) => agentOfKey({ name: `${name} · 2026-12-01`, provider: "unknown" });
    expect(of("ChatGPT")).toBe("chatgpt");
    expect(of("OpenAI")).toBe("chatgpt");
    expect(of("Visual Studio Code")).toBe("vscode");
    expect(of("VS Code")).toBe("vscode");
    expect(of("vscode")).toBe("vscode");
    expect(of("Claude Code")).toBe("claude-code");
    expect(of("claude-code")).toBe("claude-code");
    expect(of("Claude")).toBe("claude");
    expect(of("codex-mcp-client")).toBe("codex");
    expect(of("Cursor")).toBe("cursor");
  });

  it("is no agent's for the CLI before an agent uses it, or a key made by hand", () => {
    expect(agentOfKey({ name: "markbase CLI · 2026-11-01", provider: "unknown" })).toBeNull();
    expect(agentOfKey({ name: "laptop", provider: "unknown" })).toBeNull();
  });
});
