// One-click ways to add the hosted MCP server (/mcp) to an agent. Each agent
// has its own: a link the app itself opens, or a command to paste. All of them
// end at the same sign-in in the browser; none carries a key.
//
// The server is named as the local install names it (`markbase-docs`), so
// connecting this way replaces a local entry instead of sitting beside it.

export const MCP_SERVER_NAME = "markbase-docs";

/**
 * What to send the agent once Markbase is added, so the first thing it does
 * is real work in the person's vault. Shown after every connect, and copied
 * when they press Connect on the sign-in page, the last Markbase page before
 * they are back in their agent.
 */
export const FIRST_PROMPT = "Write a PRD for what I'm building and save it in my Markbase vault. Ask me up to 3 questions first.";

export type ConnectKind = "link" | "command" | "paste" | "page";

/** The agents Markbase can be added to. */
export const AGENT_IDS = ["claude", "chatgpt", "claude-code", "codex", "cursor", "vscode"] as const;

/** An agent Markbase can be added to. */
export type AgentId = (typeof AGENT_IDS)[number];

/** True for one of AGENT_IDS, as a path segment or a query value carries it. */
export function isAgentId(v: string | null | undefined): v is AgentId {
  return (AGENT_IDS as readonly string[]).includes(v ?? "");
}

export interface ConnectOption {
  id: AgentId;
  name: string;
  /** What kind of app it is, under the name. */
  caption: string;
  kind: ConnectKind;
  /** link: the address to open. paste: the page where the address is pasted. page: a web page that connects it. */
  href?: string;
  /** command: what to run. paste: the address to paste. Copied on click. */
  copy?: string;
  /** Said once the click has done its part. */
  after: string;
  /** What is left to do in the agent, in one short line, for where there is no room for `steps`. */
  next: string;
  /** What to do in the app once the server is added, in order, when it takes more than a sign-in prompt. */
  steps?: string[];
  /**
   * A sentence to send the agent so it adds Markbase itself, for an agent that
   * can run the command (Codex in its app or IDE, where there is no terminal).
   */
  ask?: string;
  /**
   * Opens the agent on a new chat with FIRST_PROMPT already typed, not sent:
   * a web address (ChatGPT) or the app's own link (Codex).
   */
  promptLink?: string;
  /**
   * Only offered on a computer. ChatGPT, until Markbase is in its directory:
   * a custom MCP server cannot be added from ChatGPT on a phone.
   */
  computerOnly?: boolean;
  /**
   * The other way to add it, behind a line of text. For a link: what to do
   * when the app did not open. A page cannot tell whether it did (the app is
   * not installed, or the browser keeps app links to itself, as some built-in
   * browsers do), so this is shown every time.
   */
  fallback?: {
    /** The line that shows it, when it is not "Didn't open? Set up by hand". */
    label?: string;
    /** The command, or the settings entry, that adds the server by hand. */
    text: string;
    /** Where that goes. */
    where: string;
    /** Where to get the app. */
    getApp: string;
  };
}

function base64(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

/** Cursor's install link: the server's mcp.json entry, base64, in `config`. */
export function cursorInstallLink(mcpUrl: string): string {
  const config = encodeURIComponent(base64(JSON.stringify({ url: mcpUrl })));
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${MCP_SERVER_NAME}&config=${config}`;
}

/** VS Code's install link: the server as URL-encoded JSON after the `?`. */
export function vscodeInstallLink(mcpUrl: string): string {
  return `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: MCP_SERVER_NAME, type: "http", url: mcpUrl }))}`;
}

/** VS Code's own command line adds a server too (`code --add-mcp`), for when the link does nothing. */
export function vscodeAddCommand(mcpUrl: string): string {
  return `code --add-mcp '${JSON.stringify({ name: MCP_SERVER_NAME, type: "http", url: mcpUrl })}'`;
}

/** The entry for Cursor's ~/.cursor/mcp.json, for when the link does nothing. */
export function cursorConfigEntry(mcpUrl: string): string {
  return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: { url: mcpUrl } } }, null, 2);
}

export function claudeCodeCommand(mcpUrl: string): string {
  return `claude mcp add --transport http ${MCP_SERVER_NAME} ${mcpUrl}`;
}

/** Codex adds the server and opens the sign-in in one command. */
export function codexCommand(mcpUrl: string): string {
  return `codex mcp add ${MCP_SERVER_NAME} --url ${mcpUrl}`;
}

/** ChatGPT opens a new chat with `prompt` in the box, not sent (`?prompt=`; `?q=` would send it). */
export function chatgptPromptLink(prompt: string): string {
  return `https://chatgpt.com/?prompt=${encodeURIComponent(prompt)}`;
}

/** The Codex app opens a new thread with `prompt` in the composer, not sent. */
export function codexPromptLink(prompt: string): string {
  return `codex://new?prompt=${encodeURIComponent(prompt)}`;
}

/**
 * Adds Markbase, signs in, then starts Codex on the first prompt: one line
 * from install to a PRD in the vault.
 */
export function codexStartCommand(mcpUrl: string): string {
  return `${codexCommand(mcpUrl)} && codex "${FIRST_PROMPT}"`;
}

/** Codex can run its own command: this asks it to. */
export function codexAsk(mcpUrl: string): string {
  return `Add Markbase: run ${codexCommand(mcpUrl)} and open the sign-in link it prints.`;
}

/**
 * What VS Code (1.146) does after its install link: an Install button, a
 * sign-in prompt right away, and Copilot Chat, which needs a GitHub sign-in
 * of its own before any agent can run.
 */
export function vscodeSteps(mcpUrl: string): string[] {
  return [
    `Click Install. When VS Code asks to sign in to ${new URL(mcpUrl).host}, click Allow, then Open, and approve in Markbase.`,
    "Chat needs a GitHub sign in (the free Copilot plan works). Sign in from the Chat panel.",
    "In Chat, pick Agent and send the prompt below.",
  ];
}

/** Where Claude's connectors are added. It has no link that adds one, so the address is pasted there. */
export const CLAUDE_CONNECTORS_URL = "https://claude.ai/customize/connectors";

/** The Markbase plugin in Claude's directory, for markbase.so itself. */
export const CLAUDE_DIRECTORY_URL = "https://claude.ai/plugins/id/plugin_01FsFmEim5BcogisbMdc24DK?via=directory";

/** The hosted service, which is the one listed in Claude's directory. A self-hosted instance is not. */
export function isHostedMarkbase(mcpUrl: string): boolean {
  return new URL(mcpUrl).host === "markbase.so";
}

function claudeOption(mcpUrl: string): ConnectOption {
  if (isHostedMarkbase(mcpUrl)) {
    return {
      id: "claude",
      name: "Claude",
      caption: "Plugin",
      kind: "page",
      href: CLAUDE_DIRECTORY_URL,
      after: "Opened the Markbase plugin in Claude. Add it, then connect Markbase and sign in.",
      next: "Add the plugin, then connect Markbase and sign in.",
      // The directory is for paid Claude plans.
      fallback: {
        label: "Can't add the plugin? Use a custom connector",
        text: mcpUrl,
        where: "In Claude, open Customize, then Connectors. Choose Add, then Add custom connector, and paste this address.",
        getApp: "https://claude.com/download",
      },
    };
  }
  return {
    id: "claude",
    name: "Claude",
    caption: "Custom connector",
    kind: "paste",
    href: CLAUDE_CONNECTORS_URL,
    copy: mcpUrl,
    after: "Address copied. In Claude, choose Add, then Add custom connector, and paste it.",
    next: "In Claude, choose Add, then Add custom connector, and paste it.",
  };
}

/**
 * A plugin added to a Claude account reaches Claude Code when it next starts
 * signed in to that account, so for markbase.so the same listing serves it.
 * The command stays for a Claude Code that runs on an API key, which gets no
 * plugins from the account, and for an instance of one's own, which the
 * listing does not reach.
 */
function claudeCodeOption(mcpUrl: string): ConnectOption {
  if (isHostedMarkbase(mcpUrl)) {
    return {
      id: "claude-code",
      name: "Claude Code",
      caption: "Plugin",
      kind: "page",
      href: CLAUDE_DIRECTORY_URL,
      after: "Opened the Markbase plugin in Claude. Add it, then start Claude Code again and sign in with /mcp.",
      next: "Add the plugin with the Claude account Claude Code is signed in to. Then start Claude Code again, and run /mcp to sign in to Markbase.",
      fallback: {
        label: "Use the terminal instead",
        text: claudeCodeCommand(mcpUrl),
        where: "Run this in your terminal, then /mcp in Claude Code to sign in. It also works when Claude Code uses an API key.",
        getApp: "https://claude.com/claude-code",
      },
    };
  }
  return {
    id: "claude-code",
    name: "Claude Code",
    caption: "CLI",
    kind: "command",
    copy: claudeCodeCommand(mcpUrl),
    after: "Command copied. Run it in your terminal, then /mcp in Claude Code to sign in.",
    next: "Then run /mcp in Claude Code to sign in.",
  };
}

/**
 * Where ChatGPT's plugins are added. It has no link that adds one, so the
 * address is pasted into its Add custom MCP server form.
 */
export const CHATGPT_APPS_URL = "https://chatgpt.com/plugins";

export function chatgptSteps(mcpUrl: string): string[] {
  return [
    "In ChatGPT Plugins, choose the plus button, then Add custom MCP server.",
    `Name it Markbase. Under Connection, paste ${mcpUrl} and keep OAuth.`,
    "Choose I understand and want to continue, then Create as a plugin. Install it and approve in Markbase.",
    "Start a new chat, type @, pick Markbase, and send the prompt below.",
  ];
}

export function connectOptions(mcpUrl: string): ConnectOption[] {
  return [
    claudeOption(mcpUrl),
    {
      id: "chatgpt",
      name: "ChatGPT",
      caption: "Custom plugin",
      kind: "paste",
      href: CHATGPT_APPS_URL,
      copy: mcpUrl,
      after: "Address copied. In ChatGPT Plugins, choose the plus button, then Add custom MCP server, and paste it.",
      next: "In ChatGPT Plugins, add a custom MCP server and paste it.",
      steps: chatgptSteps(mcpUrl),
      promptLink: chatgptPromptLink(FIRST_PROMPT),
      computerOnly: true,
    },
    claudeCodeOption(mcpUrl),
    {
      id: "codex",
      name: "Codex",
      caption: "CLI",
      kind: "command",
      copy: codexStartCommand(mcpUrl),
      after: "Command copied. Run it in your terminal and approve the sign-in. Codex then starts on your PRD.",
      // Codex 0.46 and older add the server without signing in.
      next: "Run it in your terminal and approve the sign-in. Codex then starts on your PRD. No sign-in? Update Codex and run it again.",
      ask: codexAsk(mcpUrl),
      promptLink: codexPromptLink(FIRST_PROMPT),
    },
    {
      id: "cursor",
      name: "Cursor",
      caption: "IDE",
      kind: "link",
      href: cursorInstallLink(mcpUrl),
      after: "Asked Cursor to add Markbase. Cursor should open and ask you to install it.",
      next: "Install it in Cursor, then sign in.",
      fallback: {
        text: cursorConfigEntry(mcpUrl),
        where: "Cursor did not open? Add this to ~/.cursor/mcp.json (or Cursor Settings, MCP), then sign in when Cursor asks.",
        getApp: "https://cursor.com/download",
      },
    },
    {
      id: "vscode",
      name: "VS Code",
      caption: "IDE",
      kind: "link",
      href: vscodeInstallLink(mcpUrl),
      after: "Asked VS Code to add Markbase. VS Code should open with an Install button.",
      next: "Click Install, then Allow and Open to sign in.",
      fallback: {
        text: vscodeAddCommand(mcpUrl),
        where: "VS Code did not open? Run this in a terminal instead.",
        getApp: "https://code.visualstudio.com/download",
      },
      steps: vscodeSteps(mcpUrl),
    },
  ];
}

// --- which agents are connected ----------------------------------------------

/** One agent connected to the account, as GET /api/v1/me/agents answers it. */
export interface ConnectedAgent {
  agent: AgentId;
  /** The most recent use of any of its keys. */
  last_used_at: string | null;
  /** Each of its keys may as well be Grok Bot's, which signs in under Cursor's name. */
  maybeGrokBot?: true;
}

export interface MeAgents {
  agents: ConnectedAgent[];
}

const BY_PROVIDER: Record<string, AgentId> = {
  claude_code: "claude-code",
  claude_desktop: "claude",
  codex: "codex",
  cursor: "cursor",
};

/**
 * The agent a key belongs to, or null for one that is not an agent's (the
 * desktop app's own, the CLI before an agent uses it, a key made by hand).
 *
 * The provider the key's first MCP call stamped settles it. Before that, or
 * for an agent with no provider of its own (ChatGPT, VS Code), the key's name
 * does: a connector's sign-in names the key after the client it registered.
 */
export function agentOfKey(key: { name: string; provider: string }): AgentId | null {
  const stamped = BY_PROVIDER[key.provider];
  if (stamped) return stamped;
  // Grok Bot signs in under Cursor's name: once it is known to be Grok, it is not Cursor.
  if (key.provider === "grok") return null;
  const n = key.name.toLowerCase();
  if (n.includes("chatgpt") || n.includes("openai")) return "chatgpt";
  if (n.includes("visual studio code") || n.includes("vs code") || n.includes("vscode")) return "vscode";
  if (n.includes("claude code") || n.includes("claude-code")) return "claude-code";
  if (n.includes("claude")) return "claude";
  if (n.includes("codex")) return "codex";
  if (n.includes("cursor")) return "cursor";
  return null;
}

/**
 * The options to offer on this screen: on a phone, none that only work on a
 * computer, unless the agent is already connected (it still shows as such).
 */
export function optionsFor(options: ConnectOption[], { phone, connected = () => false }: { phone: boolean; connected?: (id: AgentId) => boolean }): ConnectOption[] {
  return phone ? options.filter((o) => !o.computerOnly || connected(o.id)) : options;
}
