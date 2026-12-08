import type { Metadata } from "next";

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

export const SITE_OG_IMAGE = {
  url: "/markbase-logo.png",
  width: 1024,
  height: 1024,
  alt: "Markbase",
};

/** Title, description, canonical, Open Graph and Twitter tags for one public page. */
export function pageMetadata({
  path,
  title,
  description,
}: {
  path: string;
  title: string;
  description: string;
}): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      siteName: "Markbase",
      type: "website",
      url: path,
      title,
      description,
      images: [SITE_OG_IMAGE],
    },
    twitter: { card: "summary", title, description },
  };
}
