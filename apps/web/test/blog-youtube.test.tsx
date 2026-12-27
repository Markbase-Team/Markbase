import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BlogYouTubeEmbed } from "@/components/blog-youtube";
import { BLOG_POSTS, youtubeEmbedUrl, youtubeWatchUrl, type BlogYouTube } from "@/lib/blog";

// A post can carry someone else's YouTube video. What matters: the player is
// the privacy-enhanced one, the caption says whose video it is, readers can
// leave for YouTube, and a mistyped id never reaches the page as a broken
// player.

const talk: BlogYouTube = {
  id: "O_zcc6Xl12g",
  title: "All Code Is Slop (Except Mine), a talk by Lauren Tan",
  caption: "Lauren Tan on how the Grok Bot team ships.",
};

describe("youtubeEmbedUrl", () => {
  it("builds the privacy-enhanced player URL for an id", () => {
    expect(youtubeEmbedUrl("O_zcc6Xl12g")).toBe("https://www.youtube-nocookie.com/embed/O_zcc6Xl12g");
  });

  it("refuses anything that is not an 11-character id", () => {
    expect(youtubeEmbedUrl("https://www.youtube.com/watch?v=O_zcc6Xl12g")).toBeNull();
    expect(youtubeEmbedUrl("short")).toBeNull();
    expect(youtubeEmbedUrl('O_zcc6Xl1"g')).toBeNull();
  });
});

describe("youtubeWatchUrl", () => {
  it("links to the video on YouTube", () => {
    expect(youtubeWatchUrl("O_zcc6Xl12g")).toBe("https://www.youtube.com/watch?v=O_zcc6Xl12g");
  });
});

describe("BlogYouTubeEmbed", () => {
  it("renders the player, its title, the caption and a watch link", () => {
    const html = renderToStaticMarkup(<BlogYouTubeEmbed video={talk} />);

    expect(html).toContain('src="https://www.youtube-nocookie.com/embed/O_zcc6Xl12g"');
    expect(html).toContain('title="All Code Is Slop (Except Mine), a talk by Lauren Tan"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain("Lauren Tan on how the Grok Bot team ships.");
    expect(html).toContain('href="https://www.youtube.com/watch?v=O_zcc6Xl12g"');
  });

  it("renders nothing for an id that is not one", () => {
    expect(renderToStaticMarkup(<BlogYouTubeEmbed video={{ ...talk, id: "not-an-id" }} />)).toBe("");
  });
});

describe("posts with a YouTube video", () => {
  it("each have a valid id and a caption", () => {
    const withVideo = BLOG_POSTS.filter((p) => p.youtube);
    expect(withVideo.length).toBeGreaterThan(0);
    for (const post of withVideo) {
      expect(youtubeEmbedUrl(post.youtube!.id)).not.toBeNull();
      expect(post.youtube!.caption.length).toBeGreaterThan(0);
    }
  });
});

describe("the post page", () => {
  async function renderPost(slug: string): Promise<string> {
    const { default: BlogPostPage } = await import("@/app/blog/[slug]/page");
    return renderToStaticMarkup(await BlogPostPage({ params: Promise.resolve({ slug }) }));
  }

  it("shows the YouTube player on a post that has one", async () => {
    const post = BLOG_POSTS.find((p) => p.youtube)!;
    expect(await renderPost(post.slug)).toContain(`youtube-nocookie.com/embed/${post.youtube!.id}`);
  });

  it("shows no player on a post without one", async () => {
    const post = BLOG_POSTS.find((p) => !p.youtube)!;
    expect(await renderPost(post.slug)).not.toContain("youtube-nocookie.com");
  });
});

describe("a post's byline", () => {
  async function renderPost(slug: string): Promise<string> {
    const { default: BlogPostPage } = await import("@/app/blog/[slug]/page");
    return renderToStaticMarkup(await BlogPostPage({ params: Promise.resolve({ slug }) }));
  }

  it("names the author under the title when the post has one, and nobody when it does not", async () => {
    const withAuthor = BLOG_POSTS.find((p) => p.author)!;
    const html = await renderPost(withAuthor.slug);
    expect(html).toContain(withAuthor.author!.name);
    expect(html).toContain(`, ${withAuthor.author!.role}`);
    expect(html).toContain(`src="${withAuthor.author!.photo}"`);
    const without = BLOG_POSTS.find((p) => !p.author)!;
    expect(await renderPost(without.slug)).not.toContain(withAuthor.author!.name);
  });
});
