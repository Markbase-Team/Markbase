import { describe, it, expect } from "vitest";
import { BLOG_MARKDOWN } from "@/generated/blog-posts";
import { BLOG_POSTS, blogFaq, blogPageData, blogPostingData, plainText, type BlogPost } from "@/lib/blog";

// A comparison post answers the questions people search for, and says so in a
// way machines can read: its FAQ becomes FAQPage data, the products it compares
// become the article's `about`, and its keywords travel with it. A post without
// those carries none of them, so the older posts' data is unchanged.

const post: BlogPost = {
  slug: "markbase-vs-example",
  kind: "Note",
  title: "Markbase vs Example (2026): a test",
  date: "2026-12-07",
  summary: "A test post.",
  compares: [{ name: "Example", url: "https://example.com" }],
  keywords: ["Markbase vs Example", "Example alternative"],
};

const body = `The lead.

## At a glance

| | Example | Markbase |
|---|---|---|
| Price | $10 | Free |

## Frequently asked questions

### Is Markbase an Example alternative?

For a team's documents, **yes**. See [the docs](/docs/agents) and \`markbase.so/mcp\`.

### Is it free?

Yes, today.

Second paragraph of the answer.

### A question with no answer

## Where this comes from

Sources.
`;

describe("plainText", () => {
  it("keeps link text and drops emphasis, code marks and extra whitespace", () => {
    expect(plainText("For a **team**, see [the docs](/docs/agents)\nand `markbase.so/mcp`.")).toBe(
      "For a team, see the docs and markbase.so/mcp."
    );
  });
});

describe("blogFaq", () => {
  it("reads each ### question and its answer from the FAQ section", () => {
    expect(blogFaq(body)).toEqual([
      {
        question: "Is Markbase an Example alternative?",
        answer: "For a team's documents, yes. See the docs and markbase.so/mcp.",
      },
      { question: "Is it free?", answer: "Yes, today. Second paragraph of the answer." },
    ]);
  });

  it("accepts FAQ as the section title, whatever the case", () => {
    expect(blogFaq("Lead.\n\n## FAQ\n\n### Why?\n\nBecause.\n")).toEqual([{ question: "Why?", answer: "Because." }]);
  });

  it("is empty for a post without a FAQ section, or with one that has no questions", () => {
    expect(blogFaq("Lead.\n\n## What changed\n\n- **One.** Two.\n")).toEqual([]);
    expect(blogFaq("Lead.\n\n## Frequently asked questions\n\nNothing yet.\n")).toEqual([]);
  });

  it("drops a question with nothing under it", () => {
    expect(blogFaq("Lead.\n\n## FAQ\n\n### Alone")).toEqual([]);
  });
});

describe("blogPostingData", () => {
  it("names the compared products and the keywords on a comparison post", () => {
    const data = blogPostingData(post);
    expect(data.keywords).toBe("Markbase vs Example, Example alternative");
    expect(data.about).toEqual([
      expect.objectContaining({ "@type": "SoftwareApplication", name: "Markbase", url: "https://markbase.so" }),
      expect.objectContaining({ "@type": "SoftwareApplication", name: "Example", url: "https://example.com" }),
    ]);
  });

  it("carries neither on an ordinary post", () => {
    const { compares, keywords, ...plain } = post;
    void compares;
    void keywords;
    const data = blogPostingData(plain);
    expect(data).not.toHaveProperty("about");
    expect(data).not.toHaveProperty("keywords");
  });

  it("names a post's author as a Person working for Markbase, with their profiles", () => {
    const data = blogPostingData({
      ...post,
      author: { name: "Ada", role: "founder", photo: "/blog/ada.jpg", sameAs: ["https://example.com/ada"] },
    });
    expect(data.author).toEqual({
      "@type": "Person",
      name: "Ada",
      jobTitle: "founder",
      worksFor: expect.objectContaining({ "@type": "Organization", name: "Markbase" }),
      image: "https://markbase.so/blog/ada.jpg",
      sameAs: ["https://example.com/ada"],
    });
  });

  it("leaves out sameAs when the author has no profiles, and keeps Markbase as the author when there is none", () => {
    const bare = blogPostingData({ ...post, author: { name: "Ada", role: "founder" } }).author;
    expect(bare).not.toHaveProperty("sameAs");
    expect(bare).not.toHaveProperty("image");
    expect(blogPostingData(post).author).toEqual(expect.objectContaining({ "@type": "Organization", name: "Markbase" }));
  });
});

describe("blogPageData", () => {
  it("adds an FAQPage after the article and the breadcrumb when the body has a FAQ", () => {
    const graph = blogPageData(post, body)["@graph"];
    expect(graph.map((node) => node["@type"])).toEqual(["BlogPosting", "BreadcrumbList", "FAQPage"]);
    const faq = graph[2] as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] };
    expect(faq.mainEntity[0].name).toBe("Is Markbase an Example alternative?");
    expect(faq.mainEntity[0].acceptedAnswer.text).toBe("For a team's documents, yes. See the docs and markbase.so/mcp.");
    expect(graph[0]).toMatchObject({
      headline: post.title,
      isPartOf: { "@type": "Blog", url: "https://markbase.so/blog" },
    });
    expect(graph[1]).toMatchObject({
      itemListElement: [
        { position: 1, item: "https://markbase.so/blog" },
        { position: 2, name: post.title, item: "https://markbase.so/blog/markbase-vs-example" },
      ],
    });
  });

  it("leaves the FAQPage out when the body has no FAQ", () => {
    const graph = blogPageData(post, "Lead.\n\n## What changed\n\nText.\n")["@graph"];
    expect(graph.map((node) => node["@type"])).toEqual(["BlogPosting", "BreadcrumbList"]);
  });
});

describe("the comparison posts", () => {
  const comparisons = BLOG_POSTS.filter((p) => p.compares);

  it("each have a table, a FAQ with answers, the products they compare and keywords", () => {
    expect(comparisons.map((p) => p.slug)).toEqual([
      "mem0-letta-alternative",
      "markbase-vs-notion",
      "markbase-vs-obsidian",
      "markbase-vs-openknowledge",
    ]);
    for (const p of comparisons) {
      const markdown = BLOG_MARKDOWN[p.slug];
      expect(markdown, p.slug).toMatch(/^\| \| .+ \| Markbase \|$/m);
      expect(blogFaq(markdown).length, p.slug).toBeGreaterThanOrEqual(3);
      expect(p.keywords?.length, p.slug).toBeGreaterThan(0);
      expect(p.title, p.slug).toContain("(2026)");
      expect(p.summary.length, p.slug).toBeLessThanOrEqual(160);
    }
  });

  it("link to each other", () => {
    for (const p of comparisons) {
      for (const other of comparisons) {
        if (other !== p) expect(BLOG_MARKDOWN[p.slug], `${p.slug} → ${other.slug}`).toContain(`/blog/${other.slug}`);
      }
    }
  });
});
