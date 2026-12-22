# Markbase in the ChatGPT apps directory

What OpenAI's plugin directory asks for, filled in for Markbase. Submissions
are a ZIP of `chatgpt-plugin/` uploaded at platform.openai.com/plugins
("Upload new or existing plugin"); the old app form is gone. Only an org
owner (or someone with Apps Management Write) can submit, under a verified
developer identity. `apps/web/test/chatgpt-plugin.test.ts` checks the
package against the upload's limits.

Build the ZIP from inside the folder, so plugin.json is at its root:
`cd chatgpt-plugin && zip -r ../markbase-chatgpt-plugin.zip . -x '.*'`.
A package with `.app.json` or hooks is refused.

## Before submitting

1. **Verify the publisher.** The developer name must be an identity the
   OpenAI organization has verified. 1.0.2 listed "Markbase" while only
   Ruoxi Jia was verified (as an individual), and was rejected on 2026-12-21
   under guideline 2.1. 1.0.3 lists Ruoxi Jia. Markbase belongs to the
   company, so once its business verification is approved, a later version
   can list the company's verified name instead.
2. **Prove it works in ChatGPT.** Done on 2026-12-01 on a free ChatGPT
   account: Plugins, Add, Add custom MCP server, `https://markbase.so/mcp`,
   OAuth, Connect. Listing vaults drew the start card; "create a document"
   called `docs_createDoc` and drew the document card. No Developer mode
   was needed.
3. **Domain verification.** The portal gives a token to serve as plain text
   at `https://markbase.so/.well-known/openai-apps-challenge`; that needs a
   small route once the token is known.
4. **Check what ChatGPT makes of our tools.** 50+ tools is a lot for a
   directory app. Note any tool ChatGPT refuses or misuses; reviewers test
   the same prompts.

## Listing

The listing lives in `chatgpt-plugin/plugin.json` (`extensions.com.openai.interface`)
and uses the site's own copy (`apps/web/src/lib/seo.ts`). Limits: display
name and subtitle 30 characters, long description 4000, up to 3 default
prompts of 128.

| Field | Value |
|---|---|
| Subtitle | Always up-to-date docs |
| Category | Productivity |
| Website, support, privacy, terms | markbase.so, /contact, /privacy-policy, /terms |
| MCP server URL | https://markbase.so/mcp, OAuth with dynamic client registration |

Set in the dashboard, not the ZIP: the MCP connection and domain verification
(a token served as plain text at `/.well-known/openai-apps-challenge`), and
the reviewer's sign in under Review information.

Also required for an MCP review: a demo video (`review.demo_recording_url`)
the reviewer can open, and a demo account with sample data that signs in
with an email and password, no MFA, email codes or magic links.

## Test prompts

Each with the answer it should give, for the reviewer:

1. **"Get started with Markbase."** Calls `docs_getStarted`; lists the
   person's vaults and offers three things to try.
2. **"Summarize this conversation as a Markbase document."** Calls
   `docs_createDoc`; answers with the new document's title and link.
3. **"Review my document Launch plan and leave comments."** Calls
   `docs_readDoc`, then `docs_addComment` on specific passages.
4. **"Share Launch plan with anyone who has the link, read only."** Calls
   `docs_createLink` with `guest`; answers with the link.
5. **"Who edited Launch plan this week?"** Calls `docs_docTimeline` or
   `docs_analytics`; names people and agents per change.

Prepare a test account with a vault and a "Launch plan" document so the
reviewer's prompts have something to act on, and give its sign in in the
portal's reviewer notes.

## Screenshots

From the Developer mode run: the document card in a chat, a created
document, comments on a passage, a share link. Full size, no personal data.

## Open questions

- Destructive tools (`docs_deleteVault`, `docs_deleteDoc`) should be marked
  destructive in their annotations (they are) and confirmed by ChatGPT before
  running; check that ChatGPT asks.
- Whether to submit the full tool list or a smaller set for ChatGPT.

Sources: [submission](https://developers.openai.com/apps-sdk/deploy/submission),
[submission guidelines](https://developers.openai.com/apps-sdk/app-submission-guidelines),
[developer mode](https://developers.openai.com/api/docs/guides/developer-mode.md).
