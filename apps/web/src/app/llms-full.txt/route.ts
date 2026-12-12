import { BLOG_POSTS, blogMarkdownDocument, blogPost } from "@/lib/blog";
import { docsMarkdownDocument } from "@/lib/docs-cite";
import { docsPage, docsPages } from "@/lib/docs-nav";
import { SITE_DEFINITION, SITE_DESCRIPTION } from "@/lib/seo";

// /llms-full.txt (llmstxt.org): every docs page and every blog post in one
// file, for an agent or a crawler that wants the text rather than the list of
// links in /llms.txt. Built from the same generated content, so it is exactly
// what the site shows.

function llmsFullTxt(): string {
  const docs = docsPages()
    .map((p) => docsPage(p.slug))
    .filter((found): found is NonNullable<typeof found> => found !== null)
    .map((found) => docsMarkdownDocument(found).trim());
  const blog = BLOG_POSTS.map((p) => blogPost(p.slug))
    .filter((found): found is NonNullable<typeof found> => found !== null)
    .map(({ post, markdown }) => blogMarkdownDocument(post, markdown).trim());
  return [
    `# Markbase: the docs and the blog in full\n\n> ${SITE_DESCRIPTION}\n\n${SITE_DEFINITION} The pages are listed with their addresses in https://markbase.so/llms.txt; this file is their text.`,
    `# Docs\n\n${docs.join("\n\n")}`,
    `# Blog\n\n${blog.join("\n\n---\n\n")}`,
  ].join("\n\n") + "\n";
}

export function GET(): Response {
  return new Response(llmsFullTxt(), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
