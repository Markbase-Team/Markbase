import type { Metadata } from "next";
import Link from "next/link";
import { Avatar } from "@markbase/ui/avatar";
import { notFound } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { Markdown } from "@markbase/ui/markdown";
import { BlogYouTubeEmbed } from "@/components/blog-youtube";
import { SignupCard } from "@/components/signup-card";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import {
  BLOG_IMAGE,
  BLOG_POSTS,
  blogDate,
  blogPath,
  blogPageData,
  blogPost,
  blogSections,
  siteUrl,
} from "@/lib/blog";
import { SITE_PROSE } from "@/lib/site-prose";

// One blog post: a breadcrumb back to the list, the kind and date, the title, the
// lead, then the body's sections — a bulleted list as titled paragraphs, a
// numbered list as the dark steps block (the conventions are in @/lib/blog) —
// the sign-up card, and up to two other posts, then the site footer. Sections are set apart by space and
// tint; there are no rules. Every block fills the page's column, so text, steps
// and pictures start and end on the same two edges as the site header: no block
// sets a width of its own. The text grows on a wide window to keep its lines readable.

export function generateStaticParams() {
  return BLOG_POSTS.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const found = blogPost((await params).slug);
  if (!found) return { title: "Not found", robots: { index: false } };
  const { post } = found;
  const path = blogPath(post.slug);
  return {
    metadataBase: new URL(siteUrl()),
    title: `${post.title} — Markbase`,
    description: post.summary,
    alternates: {
      canonical: path,
      types: { "text/markdown": `${path}.md`, "application/rss+xml": "/blog/rss.xml" },
    },
    openGraph: {
      type: "article",
      title: post.title,
      description: post.summary,
      url: path,
      siteName: "Markbase",
      publishedTime: `${post.date}T00:00:00Z`,
      section: post.kind,
      images: [
        post.video
          ? { url: post.video.poster, width: post.video.width, height: post.video.height, alt: post.video.label }
          : post.image
            ? { url: post.image.src, width: post.image.width, height: post.image.height, alt: post.image.alt }
            : { url: BLOG_IMAGE.path, width: BLOG_IMAGE.width, height: BLOG_IMAGE.height, alt: "Markbase" },
      ],
      ...(post.video
        ? { videos: [{ url: `${siteUrl()}${post.video.mp4}`, width: post.video.width, height: post.video.height, type: "video/mp4" }] }
        : {}),
    },
    twitter: { card: post.video || post.image ? "summary_large_image" : "summary", title: post.title, description: post.summary },
  };
}

/** The lead: one large paragraph under the title. */
const LEAD = "prose-p:my-0 prose-p:text-[22px] prose-p:leading-normal prose-p:text-zinc-700 lg:prose-p:text-[26px]";

/** A section's body: ordinary prose; each bullet a bold title over its text, no markers; a table with its first column as row titles; an h3 as a question in the FAQ. */
const SECTION = [
  SITE_PROSE,
  "prose-base prose-p:text-zinc-600",
  "prose-ul:my-0 prose-ul:list-none prose-ul:p-0 [&_ul>li+li]:mt-7",
  "prose-li:my-0 prose-li:p-0 prose-li:text-[17px] prose-li:leading-relaxed prose-li:text-zinc-600",
  "[&_li>strong:first-child]:mb-1 [&_li>strong:first-child]:block [&_li>strong:first-child]:text-[19px] [&_li>strong:first-child]:font-semibold",
  "prose-h3:mt-8 prose-h3:mb-2 prose-h3:text-[19px] prose-h3:font-semibold",
  "prose-table:my-0 prose-table:text-[15px] prose-th:text-left prose-th:align-top prose-th:text-zinc-900 prose-td:align-top prose-td:text-zinc-600 [&_td:first-child]:font-medium [&_td:first-child]:text-zinc-900",
  "lg:prose-p:text-xl lg:prose-p:leading-relaxed lg:prose-li:text-xl lg:[&_li>strong:first-child]:text-[22px] lg:prose-h3:text-[22px] lg:prose-table:text-lg",
  "prose-img:w-full",
  // On a phone a table wider than the text scrolls inside it, not past the page's margin.
  "max-sm:prose-table:block max-sm:prose-table:overflow-x-auto",
].join(" ");

/** The text beside a steps block's heading, on the dark ground. */
const STEPS_INTRO = "prose-p:my-0 prose-p:text-base prose-p:leading-relaxed prose-p:text-zinc-300";

/** The steps themselves: no markers, each numbered in a lime circle; links white, underlined in lime. */
const STEPS = [
  "prose-base text-white prose-strong:text-white",
  "prose-ol:my-0 prose-ol:list-none prose-ol:p-0 [&_ol>li+li]:mt-4 prose-ol:[counter-reset:step]",
  "prose-li:relative prose-li:my-0 prose-li:min-h-7 prose-li:pl-11 prose-li:leading-7 prose-li:text-[17px] prose-li:text-white prose-li:[counter-increment:step]",
  "[&_li]:before:absolute [&_li]:before:top-0 [&_li]:before:left-0 [&_li]:before:flex [&_li]:before:size-7 [&_li]:before:items-center [&_li]:before:justify-center [&_li]:before:rounded-full [&_li]:before:bg-primary [&_li]:before:text-sm [&_li]:before:font-bold [&_li]:before:text-primary-foreground [&_li]:before:content-[counter(step)]",
  "prose-a:font-medium prose-a:text-white prose-a:underline prose-a:decoration-primary prose-a:decoration-2 prose-a:underline-offset-4",
  "prose-code:rounded prose-code:bg-white/15 prose-code:px-1.5 prose-code:py-0.5 prose-code:font-medium prose-code:text-white",
].join(" ");

export default async function BlogPostPage({ params }: { params: Promise<{ slug: string }> }) {
  const found = blogPost((await params).slug);
  if (!found) notFound();
  const { post, markdown } = found;
  const { lead, sections } = blogSections(markdown);
  const more = BLOG_POSTS.filter((p) => p.slug !== post.slug).slice(0, 2);

  return (
    <div className="flex min-h-svh flex-col bg-white text-zinc-900">
      <SiteHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-12">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(blogPageData(post, markdown)).replace(/</g, "\\u003c") }}
        />
        <article className="space-y-16">
          <header>
            <nav aria-label="Breadcrumb">
              <ol className="flex min-w-0 items-center gap-1.5 text-sm text-zinc-600">
                <li>
                  <Link href="/blog" className="py-2 font-medium transition hover:text-zinc-900">
                    Blog
                  </Link>
                </li>
                <li aria-hidden="true">
                  <ChevronRight className="size-3.5 text-zinc-400" />
                </li>
                <li aria-current="page" className="min-w-0 truncate text-zinc-900">
                  {post.title}
                </li>
              </ol>
            </nav>
            <div className="mt-6 flex items-center gap-2.5 text-sm text-zinc-600">
              <span className="rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground">
                {post.kind}
              </span>
              <time dateTime={post.date}>{blogDate(post.date)}</time>
              {post.author && (
                <span className="flex items-center gap-2">
                  <Avatar name={post.author.name} src={post.author.photo} className="size-6" />
                  <span>
                    by <span className="font-medium text-zinc-900">{post.author.name}</span>, {post.author.role}
                  </span>
                </span>
              )}
            </div>
            <h1 className="mt-5 text-4xl leading-[1.05] font-bold tracking-tight sm:text-6xl">{post.title}</h1>
            {lead && <Markdown content={lead} className={`mt-6 ${SITE_PROSE} ${LEAD}`} />}
          </header>

          {post.video && (
            <figure>
              <video
                className="w-full rounded-[28px] bg-zinc-100"
                width={post.video.width}
                height={post.video.height}
                poster={post.video.poster}
                aria-label={post.video.label}
                controls
                playsInline
                preload="metadata"
              >
                {post.video.webm && <source src={post.video.webm} type="video/webm" />}
                <source src={post.video.mp4} type="video/mp4" />
              </video>
            </figure>
          )}

          {post.image && (
            <figure>
              <a href={post.image.src}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className="h-auto w-full rounded-[28px]"
                  src={post.image.src}
                  width={post.image.width}
                  height={post.image.height}
                  alt={post.image.alt}
                />
              </a>
            </figure>
          )}

          {post.youtube && <BlogYouTubeEmbed video={post.youtube} />}

          {sections.map((section) =>
            section.steps ? (
              <section
                key={section.title}
                className="flex flex-wrap gap-x-14 gap-y-6 rounded-[28px] bg-zinc-900 p-8 text-white sm:p-10"
              >
                <div className="min-w-0 flex-[1_1_16rem]">
                  <h2 className="text-[28px] font-bold tracking-tight">{section.title}</h2>
                  {section.body && <Markdown content={section.body} className={`mt-2 ${STEPS_INTRO}`} />}
                </div>
                <Markdown content={section.steps} className={`min-w-0 flex-[2_1_26rem] ${STEPS}`} />
              </section>
            ) : (
              <section key={section.title}>
                <h2 className="mb-6 text-[28px] font-bold tracking-tight lg:text-[32px]">{section.title}</h2>
                <Markdown content={section.body} className={SECTION} />
              </section>
            )
          )}

          <SignupCard title={post.signup} />

          {more.length > 0 && (
            <section>
              <h2 className="mb-5 text-sm font-semibold text-zinc-600">More posts</h2>
              <ul className="grid gap-4 sm:grid-cols-2">
                {more.map((p) => (
                  <li key={p.slug}>
                    <Link
                      href={`/blog/${p.slug}`}
                      className="block rounded-3xl bg-zinc-100 p-7 transition hover:bg-zinc-200"
                    >
                      <span className="text-[13px] text-zinc-600">
                        {p.kind} · {blogDate(p.date)}
                      </span>
                      <h3 className="mt-2.5 text-xl leading-tight font-semibold tracking-tight">{p.title}</h3>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}
