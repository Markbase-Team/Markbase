import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  INDEXNOW_ENDPOINT,
  INDEXNOW_KEY,
  pageUrl,
  parseArgs,
  sitemapUrls,
  submit,
} from "./indexnow.mjs";

// The IndexNow ping against a fake fetch: the pages it sends, where it sends
// them, and each way it refuses.

function fakeFetch(answers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    const { status = 200, body = "" } = answers[url] ?? {};
    return { ok: status < 400, status, text: async () => body };
  };
  return { fetch, calls };
}

describe("indexnow", () => {
  it("serves the key from the site's public folder", () => {
    const file = new URL(`../apps/web/public/${INDEXNOW_KEY}.txt`, import.meta.url);
    expect(readFileSync(file, "utf8").trim()).toBe(INDEXNOW_KEY);
  });

  it("reads a sitemap's locations", () => {
    const xml = "<urlset><url><loc>https://a.so/</loc></url><url><loc> https://a.so/blog </loc></url></urlset>";
    expect(sitemapUrls(xml)).toEqual(["https://a.so/", "https://a.so/blog"]);
  });

  it("joins a path to the site and keeps a full URL", () => {
    expect(pageUrl("https://a.so", "/blog/x")).toBe("https://a.so/blog/x");
    expect(pageUrl("https://a.so", "https://a.so/y")).toBe("https://a.so/y");
  });

  it("parses the site and the pages", () => {
    expect(parseArgs([])).toEqual({ base: "https://markbase.so", pages: [] });
    expect(parseArgs(["--base", "https://a.so/", "/x"])).toEqual({ base: "https://a.so", pages: ["/x"] });
    expect(parseArgs(["--base"])).toEqual({ base: "https://markbase.so", pages: [] });
  });

  it("sends the named pages with the key", async () => {
    const { fetch, calls } = fakeFetch({ [INDEXNOW_ENDPOINT]: { status: 202 } });
    const urls = await submit({ base: "https://a.so", pages: ["/blog/x"], fetch });
    expect(urls).toEqual(["https://a.so/blog/x"]);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0].init.body)).toEqual({
      host: "a.so",
      key: INDEXNOW_KEY,
      keyLocation: `https://a.so/${INDEXNOW_KEY}.txt`,
      urlList: ["https://a.so/blog/x"],
    });
  });

  it("sends the whole sitemap when no page is named", async () => {
    const { fetch, calls } = fakeFetch({
      "https://a.so/sitemap.xml": { body: "<loc>https://a.so/</loc><loc>https://a.so/blog</loc>" },
    });
    const urls = await submit({ base: "https://a.so", pages: [], fetch });
    expect(urls).toEqual(["https://a.so/", "https://a.so/blog"]);
    expect(calls.map((c) => c.url)).toEqual(["https://a.so/sitemap.xml", INDEXNOW_ENDPOINT]);
  });

  it("fails when the sitemap does not answer or is empty", async () => {
    const missing = fakeFetch({ "https://a.so/sitemap.xml": { status: 404 } });
    await expect(submit({ base: "https://a.so", pages: [], fetch: missing.fetch })).rejects.toThrow("sitemap.xml answered 404");
    const empty = fakeFetch({ "https://a.so/sitemap.xml": { body: "<urlset/>" } });
    await expect(submit({ base: "https://a.so", pages: [], fetch: empty.fetch })).rejects.toThrow("no pages to send");
  });

  it("fails when IndexNow refuses", async () => {
    const { fetch } = fakeFetch({ [INDEXNOW_ENDPOINT]: { status: 403, body: "key not valid" } });
    await expect(submit({ base: "https://a.so", pages: ["/"], fetch })).rejects.toThrow("IndexNow answered 403: key not valid");
  });
});
