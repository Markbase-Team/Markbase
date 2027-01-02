import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BLOG_POSTS, blogPageData, blogPictures, blogPost, type BlogPost, type BlogVideo } from "@/lib/blog";

// A post's video and the pictures in its text, as its structured data names
// them: without this a search engine or an AI answer sees the words alone.

const post: BlogPost = { slug: "example", kind: "Note", title: "Example", date: "2026-12-27", summary: "A test post." };
const video: BlogVideo = { mp4: "/blog/a.mp4", poster: "/blog/a.jpg", width: 1920, height: 1080, seconds: 57, label: "Claude edits a document." };
const body = "Lead.\n\n## First\n\n![One](/blog/one.svg)\n\n![Two](/blog/two.svg)";
const article = (p: BlogPost, markdown: string) => blogPageData(p, markdown)["@graph"][0];

describe("a post's video in its structured data", () => {
  it("is a VideoObject with what a search result needs", () => {
    expect(article({ ...post, video }, "Lead.")).toMatchObject({
      image: ["https://markbase.so/blog/a.jpg"],
      video: {
        "@type": "VideoObject",
        name: "Example",
        description: "Claude edits a document.",
        thumbnailUrl: ["https://markbase.so/blog/a.jpg"],
        uploadDate: "2026-12-27T00:00:00Z",
        duration: "PT57S",
        contentUrl: "https://markbase.so/blog/a.mp4",
        width: 1920,
        height: 1080,
      },
    });
  });

  it("is absent when the post has none", () => {
    expect(article(post, "Lead.")).not.toHaveProperty("video");
  });
});

describe("the pictures in a post's text", () => {
  it("are found in order, leaving out links and pictures hosted elsewhere", () => {
    expect(blogPictures(`${body} [a link](/blog/x) ![far](https://example.com/y.png)`)).toEqual([
      "https://markbase.so/blog/one.svg",
      "https://markbase.so/blog/two.svg",
    ]);
  });

  it("replace the stand-in logo, and follow the post's own picture", () => {
    const pictures = ["https://markbase.so/blog/one.svg", "https://markbase.so/blog/two.svg"];
    expect(article(post, body)).toMatchObject({ image: pictures });
    expect(article({ ...post, video }, body)).toMatchObject({ image: ["https://markbase.so/blog/a.jpg", ...pictures] });
    const image = { src: "/blog/own.jpg", width: 10, height: 10, alt: "Own" };
    expect(article({ ...post, image }, body)).toMatchObject({ image: ["https://markbase.so/blog/own.jpg", ...pictures] });
    expect(article(post, "Lead.")).toMatchObject({ image: ["https://markbase.so/markbase-logo.png"] });
  });

  it("exist for every post, and each drawing says what it shows", () => {
    for (const { slug } of BLOG_POSTS) {
      for (const url of blogPictures(blogPost(slug)?.markdown ?? "")) {
        const file = path.join(__dirname, "../public", new URL(url).pathname);
        expect(existsSync(file), `${slug}: ${url}`).toBe(true);
        if (file.endsWith(".svg")) expect(readFileSync(file, "utf8"), url).toMatch(/<title[^>]*>[^<]+<\/title>\s*<desc[^>]*>[^<]+</);
      }
    }
  });
});
