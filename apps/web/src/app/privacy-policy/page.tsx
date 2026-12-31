import { pageMetadata } from "@/lib/seo";
import { Markdown } from "@markbase/ui/markdown";

export const metadata = pageMetadata({
  path: "/privacy-policy",
  title: "Privacy Policy — Markbase",
  description: "How Markbase handles your information.",
});

const CONTENT = `# Privacy Policy

_Last updated: December 31, 2026_

This Privacy Policy explains how Markbase ("the app", "we") at
markbase.so handles your information. Markbase is a place for markdown
documents that you and the AI agents you connect (Claude, ChatGPT, Codex,
Cursor and others) read and edit together. It can also optionally connect to
your Google account to help you triage email.

## Information we collect

- **Account information.** When you sign in with Google, we receive your email
  address and basic profile (name, Google account id) to identify your account.
- **Content you create.** Documents and their version history, comments,
  vaults, images and files, share links, and other content you or your agents
  add, stored so you can access it.
- **AI boss badges.** When you open the badge link your AI wrote for
  markbase.so/boss, we store what is on the badge (your type, two quotes,
  reasons and numbers) so that it has a short link. We store it without your
  name or account, and anyone with the link can see it. To have one deleted,
  send its link to the email below.
- **Connected agents.** When you connect an agent, we create an API key for
  that connection and store its name, the access you chose for it, the name
  the agent reports for itself, and when it was created and last used. Each
  change an agent makes is recorded in the document's history under that
  agent's name.
- **Connected Google (Gmail) data — only if you connect it.** If you connect a
  Gmail account, the app requests **read-only** access to your Gmail. It uses
  this to display your inbox and to classify selected emails into your
  "Attention" boards. For emails you file, we store limited metadata (sender,
  subject, a short snippet, date, and the Gmail message id) plus an AI-generated
  summary. We do **not** store full email bodies; full messages are fetched from
  Gmail on demand and shown only to you.

## How we use Google user data

- We use read-only Gmail access solely to provide the in-app features you
  request — viewing your inbox and sorting emails into your boards.
- OAuth refresh tokens are **encrypted at rest** and are never sent to your
  browser.
- We do **not** sell your Google user data, use it for advertising, or transfer
  it to others except as needed to provide the service (see "Service providers").
- The app's use and transfer of information received from Google APIs adheres to
  the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
  including the **Limited Use** requirements.

## Agents and connectors

- An agent you connect (for example through Claude's connectors, ChatGPT, or
  the Markbase MCP server) can read and change your documents within the
  access you chose for it, using the tools it calls.
- We receive only those tool calls and what they need. We do **not** receive
  your conversations with the agent.
- What a tool returns, such as a document's text, is sent to the agent and so
  to its provider (Anthropic, OpenAI, Cursor, Microsoft or another), and is
  handled under that provider's own privacy policy.
- If you install Markbase's audit hooks, they record which agent read or wrote
  which file, for a document's Analytics panel.
- When dreams are on for your account, we keep the words your agents search a
  personal vault for, and whether anything was found, for 30 days. Only that
  vault's dream uses them, to show what people look for and what your documents
  do not answer. We do not keep them for team vaults.

## Service providers

We use a few processors to run the app:

- **Supabase** — database and storage for your account and content.
- **Vercel** — application hosting.
- **Google** — sign-in and, if you connect it, the Gmail API.
- **Anthropic (Claude)** — AI features such as email classification/summaries and
  running tickets. Only the content needed for a given feature is sent to the
  model to produce the result.

## Data retention and deletion

- You can disconnect a Gmail account at any time, which removes its stored token
  and stops further access.
- You can delete your content from within the app.
- You can disconnect an agent at any time by revoking its key under API keys;
  it loses access at once. Changes it made stay in the document's history
  until you delete the document.
- To delete your account and associated data, contact us at the email below.

## Security

Data is stored with the providers above; OAuth tokens are encrypted with
AES-256-GCM. No method of storage or transmission is 100% secure, but we take
reasonable measures to protect your information.

## Changes

We may update this policy; material changes will be reflected by the "Last
updated" date above.

## Contact

Questions about this policy or your data: [hello@markbase.so](mailto:hello@markbase.so).
`;

export default function PrivacyPolicyPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-12">
      <Markdown content={CONTENT} />
    </main>
  );
}
