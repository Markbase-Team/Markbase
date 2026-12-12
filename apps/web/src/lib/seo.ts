import type { Metadata } from "next";
import { REPO_URL } from "@markbase/shared/downloads";

// The site's shared social image, and the metadata every public page carries
// about itself. A page's canonical and og:url must be its own address: left to
// the root layout, every page would claim to be the home page.

// What the site says Markbase is, in three lengths. The headline is the why,
// the tagline adds who keeps the docs current, and the description is the one
// full sentence for metadata, structured data and llms.txt. Every surface
// reads these, so the site never says two different things about itself.
export const SITE_HEADLINE = "Automate your institutional knowledge";
export const SITE_TAGLINE = "Always up-to-date docs, written by your team and your agents.";
export const SITE_DESCRIPTION =
  "Markbase keeps your team's docs up to date, written by the people and AI agents doing the work.";

// What kind of thing Markbase is, for the home page's title. Several products
// share the name, so a searcher scanning results needs the category, not the
// slogan, to tell this one apart. Kept stable: every change to the title
// resets what search engines associate with the name.
export const SITE_CATEGORY = "Collaborative markdown docs for teams and AI agents";

// The one sentence that says what Markbase is, built from the category so the
// two cannot drift. Every surface that introduces the product opens with it:
// the docs introduction, llms.txt, README.md, the npm and MCP registry
// descriptions, the ChatGPT and Claude listings (test/entity.test.ts lists
// them). Search engines and AI models resolve an entity from the same words
// met in many places; four different sentences read as four products.
export const SITE_DEFINITION = `Markbase is ${SITE_CATEGORY[0].toLowerCase()}${SITE_CATEGORY.slice(1)}: plain .md files in a folder that syncs to the cloud, edited by people in the browser or the Mac app and by agents such as Claude Code, Codex and Cursor, with version history, comments and sharing.`;

// Other projects share the name. This sentence tells search engines and AI
// models which one this is; it goes in the structured data, llms.txt and the
// FAQ, and README.md repeats it by hand.
export const SITE_DISAMBIGUATION =
  "Markbase at markbase.so is the collaborative markdown editor and sync for teams and their AI agents, by Markbase-Team on GitHub. It is unrelated to the markbase static site generator on npm (markbase.lukasbach.com), to the Markbase publishing plugin for Obsidian (markbase.xyz), and to the markbase Rust crate on crates.io, a CLI that indexes markdown files for agents.";

// The profiles this Markbase owns elsewhere, for the Organization's sameAs
// and llms.txt: the pages search engines read to decide which "Markbase" a
// name refers to. Add a profile here the day it goes live (Product Hunt,
// LinkedIn, X, Crunchbase, Wikidata, AlternativeTo, the connector directory);
// only pages we control, never a namesake's.
export const SITE_PROFILES = [
  REPO_URL,
  "https://github.com/Markbase-Team",
  "https://www.npmjs.com/package/@markbase/cli",
];

// The site's social card: 1200×630, the headline and the product screenshot,
// written by scripts/og-image.ts. A static file, so the address an AI answer
// or a chat preview keeps is the same after every deployment.
export const SITE_OG_IMAGE = {
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: `Markbase: ${SITE_HEADLINE}. A Markbase document with an AI agent's comments beside the text.`,
};

// The product screenshot: the editor with an agent's comments anchored to
// the document. Served at its own plain address (never through the image
// optimizer) so crawlers, the README and AI answers can all cite one URL.
export const SITE_SCREENSHOT = {
  url: "/welcome-doc.png",
  width: 1440,
  height: 900,
  alt: "A Markbase document in the editor, with comments from an AI agent anchored to the text",
};

/** Title, description, canonical, Open Graph and Twitter tags for one public page. */
export function pageMetadata({
  path,
  title,
  description,
  markdown,
}: {
  path: string;
  title: string;
  description: string;
  /** The page as markdown, when it has that twin: advertised as an alternate for crawlers and agents. */
  markdown?: string;
}): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path, ...(markdown ? { types: { "text/markdown": markdown } } : {}) },
    openGraph: {
      siteName: "Markbase",
      type: "website",
      url: path,
      title,
      description,
      images: [SITE_OG_IMAGE],
    },
    twitter: { card: "summary_large_image", title, description },
  };
}
