import { BLOG_MARKDOWN } from "@/generated/blog-posts";

// The blog: short notes on what changed. A post is an entry here plus its
// body, apps/web/content/blog/<slug>.md (the body starts below the title —
// the title and date are drawn from this entry). Its URL is /blog/<slug>.
// Add a new post at the top: the list is shown in this order, newest first.
//
// How a body is laid out (see blogSections and app/blog/[slug]/page.tsx):
//   - the text before the first `## ` heading is the lead, set large;
//   - each `## ` heading starts a section;
//   - a bulleted list is set as titled paragraphs — start each bullet with
//     a bold title (`- **It asks once.** After you…`);
//   - a section with a numbered list becomes the dark "steps" block: the
//     text before the list beside its heading, the steps numbered in lime.
//   - a table is set side by side, its first column as the row titles
//     (`| | Notion | Markbase |` with a blank first header cell).
//   - a `## Frequently asked questions` section whose `### ` headings are the
//     questions, each followed by its answer, also becomes FAQ structured data
//     (blogFaq), so search engines and AI answers can quote each one.

/** What a post is: a change to the product, a desktop release, or a note on
 * something around it, such as a look at the tools nearby. */
export type BlogKind = "Update" | "Release" | "Note";

export interface BlogPost {
  slug: string;
  kind: BlogKind;
  title: string;
  /** The day it was published, as YYYY-MM-DD. */
  date: string;
  /** One or two sentences, shown in the list and as the page description. */
  summary: string;
  /** A video shown under the lead, and its poster, which also becomes the share image. */
  video?: BlogVideo;
  /** A picture shown under the lead, which also becomes the share image. */
  image?: BlogImage;
  /** A YouTube video shown under the lead, played from YouTube rather than our files. */
  youtube?: BlogYouTube;
  /** For a comparison post: the products it sets Markbase against, named in its structured data. */
  compares?: ComparedProduct[];
  /** The searches the post answers, for its structured data. */
  keywords?: string[];
  /** The person who wrote it, shown under the title and named in its structured data. Without one the post is Markbase's. */
  author?: BlogAuthor;
  /** The sign-up card's headline at the end of the post, when the post's subject has a better one than the card's own. */
  signup?: string;
}

/** A post's writer: a person, so readers and AI answers know who stands behind it. */
export interface BlogAuthor {
  name: string;
  /** Their role at Markbase, shown after the name ("founder"). */
  role: string;
  /** Their photo, a file under public/ served from this path, shown beside the name. */
  photo?: string;
  /** Their profiles elsewhere (LinkedIn, GitHub, X), for schema.org's sameAs. */
  sameAs?: string[];
}

/** Jessie, who writes the notes on agent memory. */
const JESSIE: BlogAuthor = {
  name: "Jessie",
  role: "founder",
  photo: "/blog/jessie.jpg",
  sameAs: ["https://x.com/jessie_markbase"],
};

/** A product a comparison post is about, as schema.org names it. */
export interface ComparedProduct {
  name: string;
  url: string;
}

/** A post's YouTube video: someone else's video, so it always says whose it is. */
export interface BlogYouTube {
  /** The 11-character id from the watch URL (`youtube.com/watch?v=<id>`). */
  id: string;
  /** The video's title, for the player's accessible name. */
  title: string;
  /** One line under the player: who is speaking and why it is here. */
  caption: string;
}

/** The privacy-enhanced player URL for a YouTube id, or null when the id is not one. */
export function youtubeEmbedUrl(id: string): string | null {
  return /^[\w-]{11}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
}

/** The ordinary watch URL for a YouTube id, for readers who want it on YouTube. */
export function youtubeWatchUrl(id: string): string {
  return `https://www.youtube.com/watch?v=${id}`;
}

/** A post's picture: a file under public/, served from this path. */
export interface BlogImage {
  src: string;
  width: number;
  height: number;
  /** What the picture shows, for anyone who can't see it. */
  alt: string;
}

/** A post's video: files under public/, served from these paths. */
export interface BlogVideo {
  mp4: string;
  webm?: string;
  /** A still of the video (JPEG), shown before it plays. */
  poster: string;
  width: number;
  height: number;
  /** How long it runs, in whole seconds. */
  seconds: number;
  /** What the video shows, for anyone who can't watch it. */
  label: string;
}

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "codex-memory-across-sessions",
    signup: "Give Codex a memory that lasts",
    kind: "Note",
    author: JESSIE,
    title: "Codex memory across sessions: why it forgets and how to fix it",
    date: "2027-01-01",
    summary:
      "Codex memories are off by default, and they wait hours before learning from a chat. How to turn them on, why Codex still forgets, and what to write down.",
    keywords: [
      "Codex memory across sessions",
      "Codex keeps forgetting context",
      "Codex persistent memory",
      "Codex memories",
      "Codex remember previous session",
    ],
  },
  {
    slug: "what-team-docs-look-like-underneath",
    kind: "Note",
    author: JESSIE,
    title: "What 1,200 team docs look like underneath, and why they go out of date",
    date: "2026-12-27",
    summary:
      "A model of one team's 1,200 docs and the thousands of links under them. Why team documentation goes out of date, and what keeping it in sync will take.",
    image: {
      src: "/blog/what-team-docs-look-like-underneath.jpg",
      width: 1600,
      height: 2133,
      alt: "A graph of one modeled team in Markbase. 1,200 small purple and orange circles, the knowledge docs, line the edge. Thin lines run from them to 300 blue circles, the dream docs, with System design, Roadmap, Sales playbook and Help center among the largest. Lime lines run down to the blue circles from an index of seven areas, from Product to People.",
    },
    keywords: [
      "team knowledge graph",
      "keep documentation up to date",
      "why documentation goes out of date",
      "AI knowledge management",
      "AI agents update company wiki",
    ],
  },
  {
    slug: "shared-memory-for-ai-agents",
    signup: "Give your agents one shared memory",
    kind: "Note",
    author: JESSIE,
    title: "Shared memory for AI agents: one memory for Claude, Codex and Cursor",
    date: "2026-12-24",
    summary:
      "How to give Claude, Codex, Cursor and ChatGPT one memory they all read and update, so what one agent learns the next one knows. Documents beat a vector store.",
    keywords: [
      "shared memory for AI agents",
      "shared memory for coding agents",
      "share context between agents",
      "Claude Code share context between agents",
      "multi-agent shared memory",
    ],
  },
  {
    slug: "claude-code-memory-across-sessions",
    signup: "Give Claude Code a memory that lasts",
    kind: "Note",
    author: JESSIE,
    title: "Claude Code memory across sessions: what carries over and what to write down",
    date: "2026-12-24",
    summary:
      "Claude Code starts every session fresh. What it reads on the way in, what it forgets, and where to keep plans so the next session picks up where you stopped.",
    keywords: [
      "Claude Code memory across sessions",
      "Claude memory across sessions",
      "Claude Code persistent memory",
      "Claude Code remember previous session",
    ],
  },
  {
    slug: "claude-keeps-forgetting-context",
    signup: "Give Claude a memory that lasts",
    kind: "Note",
    author: JESSIE,
    title: "Why Claude keeps forgetting context — and the one-file fix",
    date: "2026-12-24",
    summary:
      "Why Claude forgets between chats and drops detail from long sessions, what context rot is, and the one fix: keep context in a file Claude re-reads every time.",
    keywords: [
      "Claude keeps forgetting",
      "Claude keeps forgetting context",
      "Claude keeps losing context",
      "Claude Code loses context",
      "context rot",
    ],
  },
  {
    slug: "claude-md-vs-agents-md",
    kind: "Note",
    author: JESSIE,
    title: "CLAUDE.md vs AGENTS.md: which to write, and how to keep one copy",
    date: "2026-12-24",
    summary:
      "Claude Code now reads AGENTS.md too, but not when a CLAUDE.md exists. What goes in each, the trap in that default, and how to keep one set of rules.",
    keywords: ["CLAUDE.md vs AGENTS.md", "CLAUDE.md", "AGENTS.md", "CLAUDE.md examples", "does Claude Code read AGENTS.md"],
  },
  {
    slug: "mem0-letta-alternative",
    kind: "Note",
    author: JESSIE,
    title: "Mem0 and Letta alternatives (2026): when agents need documents, not memories",
    date: "2026-12-24",
    summary:
      "Mem0 and Letta give one agent memory. For plans and decisions that Claude Code, Cursor and ChatGPT all read and update, a shared document vault fits better.",
    compares: [
      { name: "Mem0", url: "https://mem0.ai" },
      { name: "Letta", url: "https://www.letta.com" },
    ],
    keywords: ["Mem0 alternative", "Letta alternative", "Mem0 vs Letta", "agent memory for teams", "AI agent memory"],
  },
  {
    slug: "claude-project-linked-folder",
    kind: "Note",
    title: "Every file Claude writes in a Claude Project, shared with your team",
    date: "2026-12-23",
    summary:
      "Link a Markbase vault folder to your Claude Project and add one line to its instructions. Every plan, spec and note Claude writes there becomes a shared, versioned document your team and their agents can read.",
    keywords: ["Claude Projects linked folder", "share Claude Project files with team", "Claude project instructions", "Claude Cowork shared folder"],
  },
  {
    slug: "markbase-vs-notion",
    signup: "Try Markbase beside Notion",
    kind: "Note",
    title: "Markbase vs Notion (2026): a folder of files or a workspace of blocks",
    date: "2026-12-07",
    summary:
      "Notion is the better all-in-one workspace. Markbase keeps your team's docs as markdown files in a synced folder your agents edit. Features, prices, who wins.",
    compares: [{ name: "Notion", url: "https://www.notion.com" }],
    keywords: ["Markbase vs Notion", "Notion alternative", "Notion alternative for AI agents", "markdown knowledge base for teams"],
  },
  {
    slug: "markbase-vs-obsidian",
    kind: "Note",
    title: "Markbase vs Obsidian (2026): when the vault stops being yours alone",
    date: "2026-12-07",
    summary:
      "Both keep notes as markdown files you own. Obsidian is the better personal tool. Markbase is for the folder that becomes a team's, edited by people and agents.",
    compares: [{ name: "Obsidian", url: "https://obsidian.md" }],
    keywords: ["Markbase vs Obsidian", "Obsidian alternative for teams", "Obsidian collaboration", "shared Obsidian vault"],
  },
  {
    slug: "markbase-vs-openknowledge",
    kind: "Note",
    title: "Markbase vs OpenKnowledge (2026): a synced vault or a local clone",
    date: "2026-12-07",
    summary:
      "Inkeep's OpenKnowledge and Markbase both merge edits from people and agents on the same markdown. One is local with git as the record, one is a synced vault.",
    compares: [{ name: "OpenKnowledge", url: "https://github.com/inkeep/open-knowledge" }],
    keywords: ["Markbase vs OpenKnowledge", "OpenKnowledge alternative", "Inkeep OpenKnowledge", "markdown CRDT for AI agents"],
  },
  {
    slug: "agent-org-shared-state",
    kind: "Note",
    title: "What an xAI engineer's agent org teaches us about shared state",
    date: "2026-12-01",
    summary:
      "Lingxi Li runs more than 200 Grok agents at once, and every trick in her write-up gives them a shared memory that outlives a context window. Her four lessons, mapped onto a synced folder of markdown documents.",
    youtube: {
      id: "O_zcc6Xl12g",
      title: "All Code Is Slop (Except Mine), a talk by Lauren Tan",
      caption:
        "Lauren Tan, who builds Grok Bot with Li, on how the team ships 11,000 pull requests a month and keeps agents honest with lint rules, tests and verification. AI Engineer, November 2026.",
    },
  },
  {
    slug: "institutional-memory-for-ai-agents",
    kind: "Note",
    title: "Institutional memory for AI agents is not memory",
    date: "2026-11-25",
    summary:
      "Agent memory tools record your transcripts and search them later. Institutional memory is the written record of what your team decided and why, maintained so the next agent reads the conclusion instead of the argument.",
  },
  {
    slug: "connect-claude-connector",
    kind: "Update",
    title: "Connect Markbase to Claude in a minute",
    date: "2026-11-24",
    summary:
      "Find Markbase in Claude's connectors, sign in or sign up on the way, and choose what Claude may do. Then ask Claude to get you started, write up a chat, comment on a document and share it.",
    video: {
      mp4: "/blog/connect-claude-connector.mp4",
      webm: "/blog/connect-claude-connector.webm",
      poster: "/blog/connect-claude-connector.jpg",
      width: 1920,
      height: 1080,
      seconds: 57,
      label:
        "Markbase is connected from Claude's connectors: a new account is made during sign-in and Claude is given Owner access. Claude then shows a getting-started card, writes the chat up as a document, comments on another and makes a share link.",
    },
  },
  {
    slug: "markbase-in-claude",
    kind: "Update",
    title: "Your Markbase documents, right in the Claude chat",
    date: "2026-11-23",
    summary:
      "Ask Claude for a Markbase document and it now shows up in the conversation as it reads, not as raw text. Press Open full page to read the whole thing beside the chat.",
    video: {
      mp4: "/blog/markbase-in-claude.mp4",
      webm: "/blog/markbase-in-claude.webm",
      poster: "/blog/markbase-in-claude.jpg",
      width: 1920,
      height: 1080,
      seconds: 22,
      label:
        "Claude is asked for a Markbase document. It appears as a card in the chat, and Open full page shows the whole document beside the conversation.",
    },
  },
  {
    slug: "hosted-mcp-server",
    kind: "Update",
    title: "Connect any agent to Markbase with one address",
    date: "2026-11-20",
    summary:
      "Markbase's MCP server now runs at markbase.so/mcp. It is in Claude's connectors directory, and works with Claude Code, Codex, Cursor, VS Code, opencode, Pi and OpenClaw: sign in once and choose what the agent may do.",
  },
  {
    slug: "see-what-agents-did",
    kind: "Update",
    title: "See which agents read a doc, and which lines they wrote",
    date: "2026-11-19",
    summary:
      "Each document's Analytics panel now shows which agents read it and for whom, and who wrote each line. Useful on call, in investigations and when you review a design.",
  },
  {
    slug: "ai-sre-tools-late-2026",
    kind: "Note",
    title: "AI SRE tools in late 2026: who keeps what your agent learned",
    date: "2026-11-17",
    summary:
      "The AI SRE tools of late 2026, grouped like the r/sre list, with one question most comparisons skip: after the incident, where does what the agent learned live, and what leaves with you if you cancel.",
  },
  {
    slug: "default-markdown-app",
    kind: "Update",
    title: "Markbase can be your default markdown app",
    date: "2026-11-12",
    summary:
      "The Mac app can now open .md files when you double-click them in Finder, and asks once whether to be the default.",
  },
];

/** A post and its markdown body, or null when there is no such post. */
export function blogPost(slug: string): { post: BlogPost; markdown: string } | null {
  const post = BLOG_POSTS.find((p) => p.slug === slug);
  const markdown = BLOG_MARKDOWN[slug];
  return post && markdown !== undefined ? { post, markdown } : null;
}

/** "November 12, 2026" — the same on the server and in every time zone. */
export function blogDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** One month of the list: its name, its year, and its posts in list order. */
export interface BlogMonth {
  /** "2026-11" — unique per month, for keys. */
  key: string;
  /** "November" */
  month: string;
  /** "2026" */
  year: string;
  posts: BlogPost[];
}

/** Posts in the order given, grouped by the month they were published. */
export function groupByMonth(posts: BlogPost[]): BlogMonth[] {
  const groups: BlogMonth[] = [];
  for (const post of posts) {
    const key = post.date.slice(0, 7);
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.posts.push(post);
      continue;
    }
    const day = new Date(`${post.date}T00:00:00Z`);
    groups.push({
      key,
      month: day.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" }),
      year: day.toLocaleDateString("en-US", { year: "numeric", timeZone: "UTC" }),
      posts: [post],
    });
  }
  return groups;
}

/** "12" — the day of the month a post was published. */
export function blogDay(date: string): string {
  return String(Number(date.slice(8, 10)));
}

/** One `## ` section of a post's body. */
export interface BlogSection {
  title: string;
  /** The section's markdown — for a steps section, only what precedes the list. */
  body: string;
  /** The numbered list of a steps section, as markdown; null for any other. */
  steps: string | null;
}

/** A post's body, split into its lead and its `## ` sections. */
export function blogSections(markdown: string): { lead: string; sections: BlogSection[] } {
  const [lead, ...rest] = markdown.split(/^## +/m);
  const sections = rest.map((chunk): BlogSection => {
    const newline = chunk.indexOf("\n");
    const title = (newline === -1 ? chunk : chunk.slice(0, newline)).trim();
    const body = newline === -1 ? "" : chunk.slice(newline + 1).trim();
    const list = body.search(/^1\. /m);
    return list === -1
      ? { title, body, steps: null }
      : { title, body: body.slice(0, list).trim(), steps: body.slice(list).trim() };
  });
  return { lead: lead.trim(), sections };
}

/** One question and its answer from a post's FAQ section. */
export interface BlogFaqItem {
  question: string;
  /** The answer as plain text: links, emphasis and code marks removed. */
  answer: string;
}

/** The title that marks a post's FAQ section. */
const FAQ_TITLE = /^(frequently asked questions|faq)$/i;

/** Markdown as plain text: links keep their text, emphasis and code marks go. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A post's FAQ, from its `## Frequently asked questions` section: each `### `
 * heading is a question and the text under it the answer. Empty when the post
 * has no such section.
 */
export function blogFaq(markdown: string): BlogFaqItem[] {
  const section = blogSections(markdown).sections.find((s) => FAQ_TITLE.test(s.title));
  if (!section) return [];
  const [, ...chunks] = section.body.split(/^### +/m);
  return chunks.flatMap((chunk) => {
    const newline = chunk.indexOf("\n");
    const question = (newline === -1 ? chunk : chunk.slice(0, newline)).trim();
    const answer = newline === -1 ? "" : plainText(chunk.slice(newline + 1));
    return question && answer ? [{ question, answer }] : [];
  });
}

/** The site's address, for the absolute URLs a feed and structured data need. */
export function siteUrl(): string {
  return process.env.APP_URL ?? "https://markbase.so";
}

/** The path of the blog list, or of one post. */
export function blogPath(slug?: string): string {
  return slug ? `/blog/${slug}` : "/blog";
}

/**
 * A post as one markdown document — its title, date and summary above the
 * body. Served at /blog/<slug>.md for readers that want the source, AI
 * crawlers among them.
 */
export function blogMarkdownDocument(post: BlogPost, markdown: string): string {
  const { image } = post;
  // The post's picture goes where the page shows it: under the lead, before the first section.
  const body = image
    ? markdown.replace(/^## /m, (heading) => `![${image.alt}](${siteUrl()}${image.src})\n\n${heading}`)
    : markdown;
  return `# ${post.title}\n\n_${blogDate(post.date)} · ${post.kind}_\n\n${body.trim()}\n`;
}

/** The image a post is shown with where one is wanted and it has none of its own: search results, share cards. */
export const BLOG_IMAGE = { path: "/markbase-logo.png", width: 1024, height: 1024 };

/** Markbase as the software a comparison post is about. */
function markbaseApplication() {
  return {
    "@type": "SoftwareApplication",
    name: "Markbase",
    url: siteUrl(),
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web, macOS",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  };
}

/** A product a post compares Markbase with, as schema.org names it. */
function comparedApplication(product: ComparedProduct) {
  return {
    "@type": "SoftwareApplication",
    name: product.name,
    url: product.url,
    applicationCategory: "BusinessApplication",
  };
}

/** Markbase as schema.org sees it: the author and publisher of every post. */
export function blogOrganization() {
  const base = siteUrl();
  return {
    "@type": "Organization",
    name: "Markbase",
    url: base,
    logo: { "@type": "ImageObject", url: `${base}${BLOG_IMAGE.path}` },
  };
}

/** A post's author as schema.org sees it: a Person who works for Markbase. */
export function blogAuthorData(author: BlogAuthor) {
  return {
    "@type": "Person",
    name: author.name,
    jobTitle: author.role,
    worksFor: blogOrganization(),
    ...(author.photo ? { image: `${siteUrl()}${author.photo}` } : {}),
    ...(author.sameAs?.length ? { sameAs: author.sameAs } : {}),
  };
}

/**
 * One post as a schema.org BlogPosting — used on the post's own page and for
 * each entry of the list's Blog, so both carry the same fields (Google's
 * article result wants an image and an author on every one).
 */
export function blogPostingData(post: BlogPost) {
  const base = siteUrl();
  const url = `${base}${blogPath(post.slug)}`;
  const markbase = blogOrganization();
  return {
    "@type": "BlogPosting",
    headline: post.title,
    description: post.summary,
    image: [`${base}${post.video?.poster ?? post.image?.src ?? BLOG_IMAGE.path}`],
    datePublished: `${post.date}T00:00:00Z`,
    dateModified: `${post.date}T00:00:00Z`,
    articleSection: post.kind,
    inLanguage: "en",
    author: post.author ? blogAuthorData(post.author) : markbase,
    publisher: markbase,
    url,
    mainEntityOfPage: { "@type": "WebPage", "@id": url },
    ...(post.keywords ? { keywords: post.keywords.join(", ") } : {}),
    ...(post.compares
      ? { about: [markbaseApplication(), ...post.compares.map(comparedApplication)] }
      : {}),
  };
}

/** The pictures in a post's body, as absolute URLs, in the order they appear. */
export function blogPictures(markdown: string): string[] {
  return [...markdown.matchAll(/!\[[^\]]*\]\((\/[^)\s]+)\)/g)].map(([, src]) => `${siteUrl()}${src}`);
}

/** A post's own video as schema.org sees it, so a search or an answer can show it. */
function blogVideoData(post: BlogPost, video: BlogVideo) {
  const base = siteUrl();
  return {
    "@type": "VideoObject",
    name: post.title,
    description: video.label,
    thumbnailUrl: [`${base}${video.poster}`],
    uploadDate: `${post.date}T00:00:00Z`,
    duration: `PT${video.seconds}S`,
    contentUrl: `${base}${video.mp4}`,
    width: video.width,
    height: video.height,
  };
}

/**
 * What search engines and AI answers read about a post's page: the article and
 * where it sits, its video and the pictures in its text, plus its FAQ as an
 * FAQPage when the body has one.
 */
export function blogPageData(post: BlogPost, markdown: string) {
  const base = siteUrl();
  const url = `${base}${blogPath(post.slug)}`;
  const faq = blogFaq(markdown);
  const posting = blogPostingData(post);
  const pictures = blogPictures(markdown);
  // The logo stands in for a picture only when the post has none at all.
  const own = post.video || post.image ? posting.image : [];
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        ...posting,
        ...(pictures.length > 0 ? { image: [...own, ...pictures] } : {}),
        ...(post.video ? { video: blogVideoData(post, post.video) } : {}),
        isPartOf: { "@type": "Blog", name: "Markbase blog", url: `${base}${blogPath()}` },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Blog", item: `${base}${blogPath()}` },
          { "@type": "ListItem", position: 2, name: post.title, item: url },
        ],
      },
      ...(faq.length > 0
        ? [
            {
              "@type": "FAQPage",
              mainEntity: faq.map((item) => ({
                "@type": "Question",
                name: item.question,
                acceptedAnswer: { "@type": "Answer", text: item.answer },
              })),
            },
          ]
        : []),
    ],
  };
}
