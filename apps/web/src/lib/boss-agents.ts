// The few AIs /boss names. The prompt is plain text and works in any, so the
// page ends the row with a button for every other one: a longer list only makes
// whoever is not on it think they are left out. Addresses checked 2026-12-30.

/** Chats with a web page: one press copies the prompt and opens it. */
export const CHAT_AIS = [
  { name: "Claude", href: "https://claude.ai/new" },
  { name: "ChatGPT", href: "https://chatgpt.com/" },
  { name: "Gemini", href: "https://gemini.google.com/" },
  { name: "Grok", href: "https://grok.com/" },
] as const;

/** Agents that run in a terminal, an editor or their own app: the prompt is pasted there. */
export const CODING_AGENTS = ["Claude Code", "Cursor"] as const;
