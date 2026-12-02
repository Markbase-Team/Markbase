import { Markdown } from "@markbase/ui/markdown";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { pageMetadata } from "@/lib/seo";
import { REPO_URL } from "@markbase/shared/downloads";

export const metadata = pageMetadata({
  path: "/contact",
  title: "Contact — Markbase",
  description: "How to reach the Markbase team: email, GitHub issues and the docs.",
});

// Where a person, an app directory (ChatGPT's plugin `supportURL` must be an
// https page, not a mailto link) or a search engine is sent to reach us.
const CONTENT = `# Contact

We read every message, and we usually reply within a day.

## Email

[hello@markbase.so](mailto:hello@markbase.so) for questions, feedback, your account or anything else.

## Bugs and feature requests

Open an issue on [GitHub](${REPO_URL}/issues). Say what you did, what you expected, and what happened instead.

## How something works

The [docs](/docs) cover vaults, the desktop app, connecting an agent and self-hosting.

## Security

Found a security problem? Email [hello@markbase.so](mailto:hello@markbase.so) with "Security" in the subject, and please don't open a public issue for it.
`;

export default function ContactPage() {
  return (
    // A column the height of the window, with the page growing to fill it, so
    // the footer sits at the bottom even when there is little to read.
    <div className="flex min-h-svh flex-col bg-white text-zinc-900">
      <SiteHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-12">
        <div className="max-w-3xl">
          <Markdown content={CONTENT} />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
