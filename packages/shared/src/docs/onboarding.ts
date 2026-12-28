import { isJsonObject, type Json } from "../json";
import type { McpPrompt } from "../mcp-http";

// What a person who has just connected an agent is shown, as text.
//
// A connector cannot speak first: nothing appears in the conversation until
// the person sends a message. So the agent is told, when it connects, what
// Markbase is for and what to offer (`MCP_INSTRUCTIONS`); the person is given
// starters to pick in their agent's app (`MCP_PROMPTS`); and `docs_getStarted`
// answers with things to try (`startSuggestions`), which the Get started card
// (./apps/start-app) turns into buttons.
//
// All of it is here, in one file, because it is the part most likely to be
// rewritten once the record shows which of these people actually press.

/** The tool that answers with the account's vaults, newest documents and things to try. */
export const GET_STARTED_TOOL = "docs_getStarted";

/** Told to the agent in `initialize`. Short: it is read on every connection. */
export const MCP_INSTRUCTIONS = [
  "Markbase is the person's collaborative markdown workspace: documents live in vaults, and people and their agents edit the same documents.",
  "Use it without waiting to be pointed at it. When the person refers to earlier work, a project, a plan or a decision, search their documents with docs_searchDocs before answering from memory or asking them to paste it. When the conversation produces something they will come back to (a plan, a spec, a PRD, meeting notes, a decision), offer to save it as a Markbase document; save without asking only when they asked for it. In a conversation that has nothing to do with their work, such as a quick question, do not bring Markbase up.",
  `When the person has just connected Markbase, asks what it is or what they can do with it, or seems unsure where to begin, call ${GET_STARTED_TOOL} first and offer what it suggests.`,
  "To write something for them, create a document with docs_createDoc (it goes to their default vault unless they name one). To change one, read it with docs_readDoc, then use docs_editDoc on the exact passage; after your last edit, call docs_showChanges once. Leave a comment with docs_addComment instead of editing when you are suggesting rather than changing. When a document you read has `unconfirmed` text, ask the person about it before relying on it.",
  "To share a document, create a share link with docs_createLink (`member` for a signed-in person and their agent, `guest` for anyone with the link) and give the person the link. If it is refused because this connection was given less than Owner access, say they can share from Markbase with the Share button or raise the connection under API keys.",
  "After creating or changing a document, tell the person its title and give them its link. Every document a tool returns carries that link as `url`: give it as it is, whenever you point the person at a document, and never make one up from an id. It opens for people who already have access; to let someone else in, create a share link.",
].join(" ");

/** What the overview is made from: the part of `docs_getStarted`'s answer it needs. */
export interface VaultOverviewSource {
  vaults: { id: string; name: string }[];
  /** Newest first. */
  documents: { title: string; vault_id: string | null }[];
}

/** The most document titles the overview names, so it stays one short line. */
export const OVERVIEW_TITLES = 10;
/** A title longer than this is cut, so one odd title cannot fill the line. */
const TITLE_CHARS = 80;

/**
 * Read `docs_getStarted`'s answer (GET /docs/start) as an overview source, or
 * null when it is not one. The server's instructions and the session-start
 * hook both read it this way.
 */
export function parseVaultOverviewSource(value: Json | undefined): VaultOverviewSource | null {
  if (!isJsonObject(value) || !Array.isArray(value.vaults) || !Array.isArray(value.documents)) return null;
  const vaults: VaultOverviewSource["vaults"] = [];
  for (const v of value.vaults) {
    if (isJsonObject(v) && typeof v.id === "string" && typeof v.name === "string") vaults.push({ id: v.id, name: v.name });
  }
  const documents: VaultOverviewSource["documents"] = [];
  for (const d of value.documents) {
    if (isJsonObject(d) && typeof d.title === "string") {
      documents.push({ title: d.title, vault_id: typeof d.vault_id === "string" ? d.vault_id : null });
    }
  }
  return { vaults, documents };
}

function shortTitle(title: string): string {
  const clean = title.replace(/\s+/g, " ").trim();
  return clean.length > TITLE_CHARS ? `${clean.slice(0, TITLE_CHARS - 1)}…` : clean;
}

/**
 * One line naming the account's vaults and their newest documents, for an
 * agent that is about to start: "Your Markbase vaults: First Vault ("PRD:
 * Dark mode", "Pricing plan"), Blog. Look there …". Null for an account with
 * no vaults, which has nothing to point at. Names only: no ids, no keys.
 *
 * Told to the agent two ways, which must say the same thing: in the MCP
 * server's instructions when it connects, and by the session-start hook
 * (`markbase session-context`) when a session begins.
 */
export function vaultOverview(source: VaultOverviewSource): string | null {
  if (source.vaults.length === 0) return null;
  const titles = new Map<string, string[]>();
  for (const d of source.documents.slice(0, OVERVIEW_TITLES)) {
    if (!d.vault_id || !d.title.trim()) continue;
    titles.set(d.vault_id, [...(titles.get(d.vault_id) ?? []), shortTitle(d.title)]);
  }
  const vaults = source.vaults.map((v) => {
    const named = titles.get(v.id);
    return named?.length ? `${v.name} (${named.map((t) => `"${t}"`).join(", ")})` : v.name;
  });
  return (
    `Your Markbase vaults: ${vaults.join(", ")}. ` +
    "When the person mentions earlier work, look there (docs_searchDocs) before answering from memory or asking them to paste it."
  );
}

/** The server's instructions, with the account's overview when there is one. */
export function instructionsWith(overview: string | null): string {
  return overview ? `${MCP_INSTRUCTIONS} ${overview}` : MCP_INSTRUCTIONS;
}

/** One thing to try: a button on the Get started card, and what pressing it sends. */
export interface StartSuggestion {
  /** The button. */
  title: string;
  /** One line under it. */
  description: string;
  /** Sent into the conversation as the person's own message. */
  prompt: string;
}

/** How a suggestion names the document it is about: by title, or by asking. */
function which(title: string | null): { name: string; ask: string } {
  return title
    ? { name: `"${title}"`, ask: `my Markbase document "${title}"` }
    : { name: "one of your documents", ask: "one of my Markbase documents (ask me which)" };
}

/**
 * The things to try, for an account whose newest document is `newestTitle`
 * (null when it has none, and the person is asked which). Three, each showing
 * one thing Markbase does that a chat on its own does not: keep what was
 * worked out, get feedback without losing your text, and hand it to someone.
 */
export function startSuggestions(newestTitle: string | null): StartSuggestion[] {
  const doc = which(newestTitle);
  return [
    {
      title: "Summarize this conversation as a document",
      description: "Keep what you have worked out here as a document you can edit and share.",
      prompt:
        "Summarize this conversation as a new Markbase document in my vault: a clear title, the decisions and the open questions. Then show it to me.",
    },
    {
      title: "Review a document and comment on it",
      description: `Get comments on ${doc.name} without its text being changed.`,
      prompt: `Read ${doc.ask} and leave a few comments on it with concrete suggestions. Do not edit the text.`,
    },
    {
      title: "Share a document with someone",
      description: `Hand ${doc.name} to another person, or their agent, to read, comment on or edit.`,
      prompt:
        `Share ${doc.ask} with someone. Ask me whether they should be able to view, comment or edit, then create a share link and give it to me. ` +
        "If Markbase refuses because this connection cannot share, tell me I can share it from Markbase with the Share button, or allow sharing for this connection under API keys.",
    },
  ];
}

/**
 * The starters a person can pick in their agent's app (Claude's prompt menu,
 * `/mcp__markbase-docs__<name>` in Claude Code). They name no document: the
 * agent asks. After "get started" come the ones reached for in the middle of
 * work, which is when Markbase is otherwise forgotten: keep what was just
 * worked out, look for earlier work, write a document from scratch. The
 * onboarding ones follow.
 */
export const MCP_PROMPTS: readonly McpPrompt[] = [
  {
    name: "get_started",
    title: "Get started with Markbase",
    description: "See your vault and a few things to try.",
    text: "I just connected Markbase. Show me what I have there and what I can do with it.",
  },
  {
    name: "save_to_markbase",
    title: "Save this to Markbase",
    description: "Keep what you just worked out as a Markbase document.",
    text:
      "Save what we just worked out in this conversation (the latest draft, plan or notes) as a new Markbase document, as it stands, with a clear title. " +
      "If it is not clear which part to save, ask me first. Then tell me its title.",
  },
  {
    name: "find_related",
    title: "Find related work in Markbase",
    description: "Look in your documents for what this conversation is about.",
    text:
      "Search my Markbase documents for anything related to what we are discussing, read the most relevant ones, and tell me what in them matters here. " +
      "If nothing is related, say so.",
  },
  {
    name: "write_document",
    title: "Write a PRD or spec in Markbase",
    description: "Draft a PRD, spec or plan as a Markbase document.",
    text:
      "Help me write a PRD, spec or plan as a Markbase document. First look in my Markbase documents for related earlier work. " +
      "Then ask me what it is for and the few things you need, draft it, and save it as a new document. Tell me its title when it is done.",
  },
  {
    name: "summarize_conversation",
    title: "Summarize this conversation as a document",
    description: "Keep this conversation as a Markbase document.",
    text: startSuggestions(null)[0].prompt,
  },
  {
    name: "review_document",
    title: "Review a document and comment on it",
    description: "Get comments on a document without its text being changed.",
    text: startSuggestions(null)[1].prompt,
  },
  {
    name: "share_document",
    title: "Share a document with someone",
    description: "Hand a document to another person or their agent.",
    text: startSuggestions(null)[2].prompt,
  },
];
