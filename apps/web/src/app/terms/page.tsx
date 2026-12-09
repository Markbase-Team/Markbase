import { pageMetadata } from "@/lib/seo";
import { Markdown } from "@markbase/ui/markdown";

export const metadata = pageMetadata({
  path: "/terms",
  title: "Terms of Service — Markbase",
  description: "Terms governing use of Markbase.",
});

const CONTENT = `# Terms of Service

_Last updated: December 8, 2026_

These Terms govern your use of Markbase at markbase.so
("the app"). By using the app, you agree to these Terms.

## The service

Markbase is a workspace for markdown documents that you, your team and the AI
agents you connect (Claude, ChatGPT, Codex, Cursor and others) read and edit
together. Documents live in vaults that sync as plain .md files to the folders
you mount, with version history, comments and sharing. Optional features such
as connecting a Gmail account are described in the
[Privacy Policy](/privacy-policy).

## Your responsibilities

- You are responsible for the accounts and agents you connect and the content
  you or they submit.
- Don't use the app to break the law or to access data you aren't authorized to
  access.
- If you connect a Google account, you authorize the app to access it as
  described in the [Privacy Policy](/privacy-policy); you can revoke access at any
  time.

## Third-party services

The app relies on third parties (Supabase, Vercel, Google, Anthropic). An agent
you connect sends what it reads to its own provider. Your use of those services
through the app is also subject to their terms.

## No warranty

The app is provided "as is" and "as available", without warranties of any kind.
We do not guarantee it will be uninterrupted, error-free, or secure.

## Limitation of liability

To the maximum extent permitted by law, we are not liable for any indirect,
incidental, or consequential damages arising from your use of the app.

## Changes

We may update these Terms; continued use after changes means you accept them.

## Contact

[hello@markbase.so](mailto:hello@markbase.so).
`;

export default function TermsPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-12">
      <Markdown content={CONTENT} />
    </main>
  );
}
