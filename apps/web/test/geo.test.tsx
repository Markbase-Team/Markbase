import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SITE_DISAMBIGUATION, SITE_HEADLINE, SITE_OG_IMAGE, SITE_PROFILES, SITE_SCREENSHOT } from "@/lib/seo";

// What an AI answer engine or a link preview gets when it looks Markbase up:
// a real picture of the product at an address that does not change, and a
// sentence that tells this Markbase from the two other projects of that name.
// Both came from watching an assistant show a broken image for the landing
// page and the screenshots of markbase.lukasbach.com for "Markbase".

vi.mock("@/components/site-header", () => ({ SiteHeader: () => <header>site header</header> }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: async () => null }));
vi.mock("@markbase/docs/server", () => ({ listPublishedDocs: async () => [], dreamsOnFor: async () => false }));
vi.mock("@/lib/latest-release", () => ({ latestMacVersion: async () => null }));
vi.mock("@/components/stay-in-touch", () => ({ StayInTouchForm: () => null }));
vi.mock("next/font/local", () => ({ default: () => ({ className: "font", variable: "font" }) }));

const PUBLIC = join(__dirname, "../public");

/** Width and height from a PNG's header. */
function pngSize(file: string): { width: number; height: number } {
  const png = readFileSync(join(PUBLIC, file));
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

async function landingHtml(): Promise<string> {
  const { MarkbaseLanding } = await import("@/app/markbase-landing");
  return renderToStaticMarkup(await MarkbaseLanding());
}

function structuredData(html: string): { "@graph": Record<string, unknown>[] } {
  return JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1] ?? "{}");
}

describe("the pictures", () => {
  it("are static files of the size their metadata claims", () => {
    expect(pngSize(SITE_OG_IMAGE.url)).toEqual({ width: 1200, height: 630 });
    expect(pngSize(SITE_SCREENSHOT.url)).toEqual({ width: SITE_SCREENSHOT.width, height: SITE_SCREENSHOT.height });
    expect(SITE_OG_IMAGE.alt).toContain(SITE_HEADLINE);
  });

  it("make the social card a large one on every page", async () => {
    const { metadata } = await import("@/app/layout");
    expect(metadata.twitter).toEqual({ card: "summary_large_image" });
    expect(metadata.openGraph?.images).toEqual([SITE_OG_IMAGE]);
    const { pageMetadata } = await import("@/lib/seo");
    const page = pageMetadata({ path: "/docs", title: "Docs", description: "d" });
    expect(page.twitter).toMatchObject({ card: "summary_large_image" });
    expect(page.openGraph?.images).toEqual([SITE_OG_IMAGE]);
  });

  it("appear on the landing at their plain address, not an optimizer URL", async () => {
    const html = await landingHtml();
    const sources = [...html.matchAll(/<img[^>]*src="([^"]*)"/g)].map((m) => m[1]);
    expect(sources).toContain(SITE_SCREENSHOT.url);
    expect(sources.filter((s) => s.includes("welcome-doc"))).toEqual([SITE_SCREENSHOT.url, SITE_SCREENSHOT.url]);
    expect(html).toContain(`alt="${SITE_SCREENSHOT.alt}"`);
  });

  it("load a small still with the page, and leave the loop for after", async () => {
    const gif = readFileSync(join(PUBLIC, SITE_SCREENSHOT.motionUrl));
    expect(gif.toString("latin1", 0, 6)).toBe("GIF89a");
    expect({ width: gif.readUInt16LE(6), height: gif.readUInt16LE(8) }).toEqual({ width: SITE_SCREENSHOT.width, height: SITE_SCREENSHOT.height });
    const html = await landingHtml();
    expect(html).not.toContain(SITE_SCREENSHOT.motionUrl);
    expect(html.split(`srcSet="${SITE_SCREENSHOT.webp}"`)).toHaveLength(3);
    for (const file of SITE_SCREENSHOT.webp.split(", ").map((s) => s.split(" ")[0])) {
      expect(statSync(join(PUBLIC, file)).size).toBeLessThan(200_000);
    }
  });

  it("are the app's screenshot in the structured data", async () => {
    const graph = structuredData(await landingHtml())["@graph"];
    const app = graph.find((n) => n["@type"] === "SoftwareApplication");
    expect(app).toMatchObject({
      applicationSubCategory: "Collaborative markdown editor",
      image: `https://markbase.so${SITE_SCREENSHOT.url}`,
      screenshot: {
        "@type": "ImageObject",
        url: `https://markbase.so${SITE_SCREENSHOT.url}`,
        width: SITE_SCREENSHOT.width,
        height: SITE_SCREENSHOT.height,
        caption: SITE_SCREENSHOT.alt,
      },
    });
  });

  // The script that writes og.png (scripts/og-image.ts) is not run here: it
  // needs sharp's native binary, which CI's Linux install does not carry. The
  // first test checks the file it wrote.
});

describe("the name", () => {
  it("names both namesakes and this project's own addresses", () => {
    expect(SITE_DISAMBIGUATION).toMatch(/^Markbase at markbase\.so /);
    for (const other of ["markbase.lukasbach.com", "markbase.xyz", "Markbase-Team"]) expect(SITE_DISAMBIGUATION).toContain(other);
    expect(SITE_DISAMBIGUATION).not.toMatch(/—|--/);
  });

  it("is told apart in the structured data, with the FAQ as data", async () => {
    const graph = structuredData(await landingHtml())["@graph"];
    const org = graph.find((n) => n["@type"] === "Organization");
    const app = graph.find((n) => n["@type"] === "SoftwareApplication");
    expect(org?.disambiguatingDescription).toBe(SITE_DISAMBIGUATION);
    expect(app?.disambiguatingDescription).toBe(SITE_DISAMBIGUATION);
    const faq = graph.find((n) => n["@type"] === "FAQPage") as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] };
    expect(faq.mainEntity.length).toBeGreaterThan(5);
    const name = faq.mainEntity.find((q) => q.acceptedAnswer.text === SITE_DISAMBIGUATION);
    expect(name?.name).toMatch(/static site generator/);
  });

  it("links the profiles this Markbase owns from the Organization and llms.txt", async () => {
    expect(SITE_PROFILES).toContain("https://github.com/Markbase-Team/Markbase");
    for (const url of SITE_PROFILES) expect(url).toMatch(/^https:\/\//);
    const org = structuredData(await landingHtml())["@graph"].find((n) => n["@type"] === "Organization");
    expect(org?.sameAs).toEqual(SITE_PROFILES);
    const { GET } = await import("@/app/llms.txt/route");
    expect(await GET().text()).toContain(`- Also at: ${SITE_PROFILES.join(", ")}\n`);
  });

  it("is what the terms page says the service is", async () => {
    const { default: TermsPage } = await import("@/app/terms/page");
    const html = renderToStaticMarkup(TermsPage());
    expect(html).toMatch(/workspace for markdown documents/);
    expect(html).not.toMatch(/personal tool|tracking projects/);
  });

  it("is told apart on the landing's FAQ, in llms.txt and in the docs introduction", async () => {
    expect(await landingHtml()).toContain(SITE_DISAMBIGUATION.replace(/'/g, "&#x27;"));
    const { GET } = await import("@/app/llms.txt/route");
    const llms = await GET().text();
    expect(llms).toContain(`- Not to be confused: ${SITE_DISAMBIGUATION}`);
    expect(llms).toContain(`## Images\n\n- [Product screenshot](https://markbase.so${SITE_SCREENSHOT.url}): ${SITE_SCREENSHOT.alt}`);
    expect(llms).toContain(`- [Social card](https://markbase.so${SITE_OG_IMAGE.url})`);
    const { docsPage } = await import("@/lib/docs-nav");
    expect(docsPage("introduction")?.markdown).toMatch(/not the `markbase` static site generator on npm[\s\S]*markbase\.xyz/);
  });
});
