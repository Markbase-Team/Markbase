// The AIs /boss names, so that whoever comes sees their own. The prompt is
// plain text and needs none of these in particular: the page says so too.
// Names and addresses checked on 2026-12-30 (Mistral's Le Chat is now Vibe).

/** Chats with a web page: one press copies the prompt and opens it. */
export const CHAT_AIS = [
  { name: "Claude", href: "https://claude.ai/new" },
  { name: "ChatGPT", href: "https://chatgpt.com/" },
  { name: "Gemini", href: "https://gemini.google.com/" },
  { name: "Grok", href: "https://grok.com/" },
  { name: "Copilot", href: "https://copilot.microsoft.com/" },
  { name: "Meta AI", href: "https://www.meta.ai/" },
  { name: "Perplexity", href: "https://www.perplexity.ai/" },
  { name: "DeepSeek", href: "https://chat.deepseek.com/" },
  { name: "Kimi", href: "https://www.kimi.com/" },
  { name: "Qwen", href: "https://chat.qwen.ai/" },
  { name: "豆包 Doubao", href: "https://www.doubao.com/" },
  { name: "Vibe by Mistral", href: "https://chat.mistral.ai/" },
] as const;

/** Agents that run in a terminal, an editor or their own app: the prompt is pasted there. */
export const CODING_AGENTS = ["Claude Code", "Codex", "Cursor", "GitHub Copilot", "Antigravity", "OpenCode", "Devin", "Cline"] as const;
