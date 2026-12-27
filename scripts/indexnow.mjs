#!/usr/bin/env node
// Tell Bing (and the other IndexNow engines: Yandex, Naver, Seznam) that pages
// on markbase.so are new or changed, so they crawl them in minutes instead of
// waiting for the next sitemap read. ChatGPT search and Copilot answer from
// Bing's index. Node 22, no dependencies.
//
//   node scripts/indexnow.mjs [--base <url>] [<path or url> ...]
//
// With no pages named, it sends every URL in the site's sitemap.xml. The key
// is public by design: IndexNow checks that <base>/<key>.txt holds it, which
// proves the sender controls the site (apps/web/public/<key>.txt).

import { pathToFileURL } from "node:url";

export const INDEXNOW_KEY = "8af2c4f1f7b6979b818326f675d5e35f";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
const DEFAULT_BASE = "https://markbase.so";

/** The <loc> entries of a sitemap. */
export function sitemapUrls(xml) {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
}

/** A page as a full URL on the site: a path is joined to the base. */
export function pageUrl(base, page) {
  return new URL(page, `${base}/`).toString();
}

/** The command line: the site and the pages named on it. */
export function parseArgs(argv) {
  let base = DEFAULT_BASE;
  const pages = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--base") base = argv[++i] ?? DEFAULT_BASE;
    else pages.push(argv[i]);
  }
  return { base: base.replace(/\/+$/, ""), pages };
}

/** Send the pages, or the whole sitemap, to IndexNow; resolves to the URLs sent. */
export async function submit({ base, pages, fetch = globalThis.fetch }) {
  let urls = pages.map((p) => pageUrl(base, p));
  if (urls.length === 0) {
    const res = await fetch(`${base}/sitemap.xml`);
    if (!res.ok) throw new Error(`sitemap.xml answered ${res.status}`);
    urls = sitemapUrls(await res.text());
  }
  if (urls.length === 0) throw new Error("no pages to send");
  const host = new URL(base).host;
  const res = await fetch(INDEXNOW_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host,
      key: INDEXNOW_KEY,
      keyLocation: `${base}/${INDEXNOW_KEY}.txt`,
      urlList: urls,
    }),
  });
  // 200 and 202 both mean taken; 202 is "key not checked yet".
  if (res.status !== 200 && res.status !== 202) {
    throw new Error(`IndexNow answered ${res.status}: ${await res.text()}`);
  }
  return urls;
}

/* v8 ignore next 9 -- the entry point; submit() is what the tests check */
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  submit(parseArgs(process.argv.slice(2))).then(
    (urls) => console.log(`IndexNow took ${urls.length} URL(s):\n${urls.join("\n")}`),
    (err) => {
      console.error(err.message);
      process.exitCode = 1;
    },
  );
}
