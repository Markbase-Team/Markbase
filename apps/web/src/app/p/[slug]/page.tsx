import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { getPublishedTabs, getUserDisplay, publishedLinks } from "@markbase/docs/server";
import { markdownToHtml, excerpt } from "@markbase/shared/docs/html";
import { linkDocImages, markdownToDoc, titleAbove } from "@markbase/shared/docs";
import { cn } from "@/lib/utils";
import { SITE_HEADLINE } from "@/lib/seo";
import { DocTitle } from "@markbase/docs/ui/doc-title";
import { PublishedTabs } from "@markbase/docs/ui/published-tabs";
// Reuse the editor's content styling so published pages look identical.
import "@markbase/docs/ui/tiptap.css";
import { MermaidDiagrams } from "@markbase/docs/ui/mermaid-diagrams";

// ISR: cache the public page, refresh a few minutes after an edit.
export const revalidate = 300;

function baseUrl(): string {
  return process.env.APP_URL ?? "https://markbase.so";
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const data = await getPublishedTabs(slug);
  if (!data) return { title: "Not found", robots: { index: false } };

  const first = data.tabs[0];
  const description = excerpt(first.content);
  const url = `${baseUrl()}/p/${slug}`;
  return {
    metadataBase: new URL(baseUrl()),
    title: first.title,
    description,
    alternates: { canonical: `/p/${slug}`, types: { "text/markdown": `/p/${slug}.md` } },
    openGraph: {
      type: "article",
      title: first.title,
      description,
      url,
      publishedTime: data.publishedAt ?? undefined,
      modifiedTime: data.updatedAt,
    },
    twitter: { card: "summary_large_image", title: first.title, description },
  };
}

export default async function PublishedDocPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const data = await getPublishedTabs(slug);
  if (!data) notFound();

  const owner = await getUserDisplay(data.ownerId);
  // The name the owner chose, else their sign-in's — never their email: this
  // page is public. With no name there is no author: crediting Markbase would
  // pass someone else's page off as ours.
  const authorName = owner.name;
  const tabs = await Promise.all(data.tabs.map(async (t) => ({
    id: t.id,
    title: t.title,
    heading: titleAbove(markdownToDoc(t.content), t.title),
    // Vault images point at the one route to a document's images, which signs
    // a URL when asked: cached HTML never holds an expiring link.
    html: markdownToHtml(linkDocImages(t.content, t.id), await publishedLinks(t)),
  })));

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: tabs[0].title,
    description: excerpt(data.tabs[0].content),
    datePublished: data.publishedAt ?? undefined,
    dateModified: data.updatedAt,
    author: authorName ? { "@type": "Person", name: authorName } : undefined,
    mainEntityOfPage: { "@type": "WebPage", "@id": `${baseUrl()}/p/${slug}` },
    // Where the page is published, so an answer that cites it knows the site.
    isPartOf: { "@type": "WebSite", name: "Markbase", url: baseUrl() },
  };

  const hasTabs = tabs.length > 1;
  return (
    <main
      className={cn(
        "mx-auto flex w-full flex-1 flex-col px-6 pt-12 pb-6",
        hasTabs ? "max-w-5xl" : "max-w-3xl"
      )}
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      {/* Takes the height the footer leaves, so on a short page the footer sits
          at the bottom of the window and not under the last line. */}
      <div className="flex-1 pb-16">
        {hasTabs ? (
          <PublishedTabs tabs={tabs} />
        ) : (
          <>
            {tabs[0].heading && <DocTitle title={tabs[0].heading} />}
            <article
              className="ProseMirror prose prose-sm max-w-none dark:prose-invert"
              dangerouslySetInnerHTML={{ __html: tabs[0].html }}
            />
          </>
        )}
        {/* Draws any ```mermaid the server could only emit as source. Covers both
            branches above — tabs render into the same document. */}
        <MermaidDiagrams />
      </div>
      <footer className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t pt-6 text-sm text-muted-foreground">
        {/* Not for Markbase's own pages, or an owner with no name: the credit
            at the end already says Markbase. */}
        {authorName && authorName !== "Markbase" && (
          <>
            <span>Published by {authorName}</span>
            <span aria-hidden>·</span>
          </>
        )}
        <a
          href={`/p/${slug}/download`}
          download
          className="inline-flex items-center gap-1 font-medium text-foreground hover:underline"
        >
          <Download className="size-3.5" />
          Download .md
        </a>
        <span aria-hidden>·</span>
        {/* The credit names the product and its one line, the words every
            other surface uses, so each published page says which Markbase. */}
        <span>
          <Link href="/" className="font-medium text-foreground hover:underline">
            <Image src="/markbase-logo.png" alt="" width={16} height={16} className="mr-1.5 inline size-4 object-contain align-[-3px]" />
            Published with Markbase
          </Link>
          : {SITE_HEADLINE}
        </span>
      </footer>
    </main>
  );
}
