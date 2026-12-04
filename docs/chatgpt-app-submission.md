# Markbase in the ChatGPT apps directory

What OpenAI's submission portal asks for, filled in for Markbase. The portal
is in the OpenAI Platform dashboard; it publishes apps as plugins. Only an
org owner (or someone given the role) can submit, and the publisher identity
has to be verified first.

## Before submitting

1. **Verify the publisher.** In the OpenAI Platform dashboard, verify the
   identity the app is published under (Markbase). A mismatched or unverified
   publisher is a stated reason for rejection.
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

| Field | Value |
|---|---|
| App name | Markbase |
| Short description | Markdown documents you and your agents write together. |
| Long description | Markbase keeps your markdown documents in vaults that sync to your Mac, the web and every agent you connect. Ask ChatGPT to write a document, edit a passage, leave a comment, or share a link, and see who wrote each line. |
| Category | Productivity |
| Website | https://markbase.so |
| Privacy policy | https://markbase.so/privacy-policy |
| Terms | https://markbase.so/terms |
| Support | (an address the team reads) |
| Logo | the lime M mark, square PNG |
| MCP server URL | https://markbase.so/mcp |
| Auth | OAuth (dynamic client registration at /oauth/register, authorize at /oauth/authorize) |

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
5. **"Who edited Launch plan this week?"** Calls `docs_history` or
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
