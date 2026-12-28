import { REPO_URL } from "@markbase/shared/downloads";
import { FREE_LIMITS, PRICING_PAGE } from "@markbase/shared/limits";
import { BLOG_POSTS } from "@/lib/blog";
import { SITE_DEFINITION, SITE_DESCRIPTION, SITE_DISAMBIGUATION, SITE_OG_IMAGE, SITE_PROFILES, SITE_SCREENSHOT } from "@/lib/seo";
import { DOCS_NAV, docsDescription, docsPage } from "@/lib/docs-nav";

// /llms.txt (llmstxt.org): what Markbase is and where its pages are, for AI
// crawlers and agents. Built from the docs' table of contents and the blog, so
// it lists exactly the pages that exist; it used to be a hand-written file that
// went on linking to pages long after they were deleted.

const SITE = "https://markbase.so";

const INTRO = `# Markbase

> ${SITE_DESCRIPTION} A team's documents are plain .md files in a folder anyone can mount, often a repository's docs/ folder. A background sync keeps that folder and the cloud in step both ways: people edit in a WYSIWYG editor in the browser or the Mac app, agents such as Claude Code, Codex and Cursor edit the files on disk, and concurrent edits merge.

${SITE_DEFINITION}

- Every change is attributed to the person or agent who made it, with version history.
- Comments anchor to the exact text. Documents are shared with roles (viewer, commenter, editor) or by link with people who have no account.
- Open source (Apache-2.0) and self-hostable on Supabase with Docker or Vercel; free for up to ${FREE_LIMITS.documents} documents at ${SITE}, with a paid plan for more (${SITE}${PRICING_PAGE}).
- Clients: the web app, a macOS desktop app, and a CLI (@markbase/cli) that runs the sync, an MCP server and the HTTP API.
- HTTP API: an OpenAPI 3.1 document at ${SITE}/api/v1/openapi.json lists every endpoint an agent may call; MCP server at ${SITE}/mcp.
- Source: ${REPO_URL}
- Also at: ${SITE_PROFILES.join(", ")}
- Not to be confused: ${SITE_DISAMBIGUATION}
- Full text of the docs and the blog in one file: ${SITE}/llms-full.txt. Each docs page and post is also served as markdown at its address with .md added.`;

// Pictures of the product at plain addresses, so an answer that shows one
// shows this Markbase.
const IMAGES = `## Images

- [Product screenshot](${SITE}${SITE_SCREENSHOT.url}): ${SITE_SCREENSHOT.alt} (${SITE_SCREENSHOT.width}×${SITE_SCREENSHOT.height} PNG)
- [Social card](${SITE}${SITE_OG_IMAGE.url}): the headline over the product screenshot (${SITE_OG_IMAGE.width}×${SITE_OG_IMAGE.height} PNG)`;

function llmsTxt(): string {
  const sections = DOCS_NAV.map((section) => {
    const lines = section.pages.map((p) => {
      const found = docsPage(p.slug);
      const description = found ? `: ${docsDescription(found.markdown)}` : "";
      return `- [${p.title}](${SITE}/docs/${p.slug})${description}`;
    });
    return `## ${section.title}\n\n${lines.join("\n")}`;
  });
  const blog = [
    `- [Blog](${SITE}/blog): short notes on what changed, newest first. Feed: ${SITE}/blog/rss.xml`,
    ...BLOG_POSTS.map((p) => `- [${p.title}](${SITE}/blog/${p.slug}.md): ${p.summary}`),
  ];
  return [
    INTRO,
    ...sections,
    `## Blog\n\n${blog.join("\n")}`,
    IMAGES,
    `## Optional\n\n- [Pricing](${SITE}${PRICING_PAGE}): the plans\n- [Releases](${SITE}/releases): the desktop app's releases\n- [Contact](${SITE}/contact)\n- [Privacy](${SITE}/privacy-policy)\n- [Terms](${SITE}/terms)`,
  ].join("\n\n") + "\n";
}

export function GET(): Response {
  return new Response(llmsTxt(), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
