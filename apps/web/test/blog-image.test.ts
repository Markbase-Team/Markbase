import { describe, it, expect } from "vitest";
import { blogMarkdownDocument, blogPostingData, type BlogPost } from "@/lib/blog";

// A post's own picture: named in its structured data, and placed in its
// markdown copy where the page shows it, so a reader of either knows of it.

const post: BlogPost = { slug: "example", kind: "Note", title: "Example", date: "2026-12-27", summary: "A test post." };
const image = { src: "/blog/example.jpg", width: 1600, height: 2133, alt: "A graph, $& all" };
const body = "The lead.\n\n## First\n\nText.\n\n## Second\n\nMore.";

describe("a post with a picture", () => {
  it("names it in the structured data, and the logo when there is none", () => {
    expect(blogPostingData({ ...post, image }).image).toEqual(["https://markbase.so/blog/example.jpg"]);
    expect(blogPostingData(post).image).toEqual(["https://markbase.so/markbase-logo.png"]);
  });

  it("has it once in the markdown copy, between the lead and the first section", () => {
    expect(blogMarkdownDocument({ ...post, image }, body)).toContain(
      "The lead.\n\n![A graph, $& all](https://markbase.so/blog/example.jpg)\n\n## First\n\nText.\n\n## Second"
    );
    expect(blogMarkdownDocument(post, body)).not.toContain("![");
  });
});
