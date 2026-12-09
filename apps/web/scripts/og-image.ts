// sharp is the copy Next.js itself depends on; nothing here is bundled into the app.
import sharp from "sharp";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SITE_HEADLINE, SITE_TAGLINE } from "../src/lib/seo";

// Writes public/og.png, the 1200×630 image social cards and AI answers show
// for the site: the brand lime, the headline, and the product screenshot
// (public/welcome-doc.png) peeking in from below, the way the landing's
// closing section shows it. Run `npm run gen:og` after changing the headline,
// the tagline or the screenshot, and commit the result: the file is static so
// its address never changes between deployments.

const W = 1200;
const H = 630;
const LIME = "#e5ff6e";
const INK = "#18181b";
const web = join(import.meta.dirname, "..");
const FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif";

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Splits the headline in two lines at the word nearest the middle. */
function twoLines(text: string): [string, string] {
  const words = text.split(" ");
  let best = 1;
  for (let i = 1; i < words.length; i++) {
    const left = words.slice(0, i).join(" ").length;
    const right = words.slice(i).join(" ").length;
    if (Math.abs(left - right) < Math.abs(words.slice(0, best).join(" ").length - words.slice(best).join(" ").length)) best = i;
  }
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

/** The social card as a PNG. */
export async function ogImage(): Promise<Buffer> {
  const [line1, line2] = twoLines(SITE_HEADLINE);
  const text = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <rect width="${W}" height="${H}" fill="${LIME}"/>
  <text x="148" y="106" font-family="${FONT}" font-size="34" font-weight="700" fill="${INK}" letter-spacing="-1">Markbase</text>
  <text x="72" y="236" font-family="${FONT}" font-size="64" font-weight="700" fill="${INK}" letter-spacing="-2.5">${escape(line1)}</text>
  <text x="72" y="308" font-family="${FONT}" font-size="64" font-weight="700" fill="${INK}" letter-spacing="-2.5">${escape(line2)}</text>
  <text x="72" y="362" font-family="${FONT}" font-size="26" fill="#3f3f46">${escape(SITE_TAGLINE)}</text>
</svg>`);

  const logo = await sharp(join(web, "public/markbase-logo.png")).resize(56, 56).png().toBuffer();

  // The screenshot, 900 wide with rounded corners and a hairline, cut to the
  // part that fits above the bottom edge.
  const shotW = 900;
  const shotTop = 400;
  const visible = H - shotTop;
  const radius = 18;
  const frame = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${shotW}" height="${visible}">
  <rect x="0" y="0" width="${shotW}" height="${visible + radius * 2}" rx="${radius}" fill="#fff"/>
</svg>`);
  const shot = await sharp(join(web, "public/welcome-doc.png"))
    .resize({ width: shotW })
    .extract({ left: 0, top: 0, width: shotW, height: visible })
    .composite([{ input: frame, blend: "dest-in" }])
    .png()
    .toBuffer();
  const border = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${shotW}" height="${visible}">
  <rect x="1" y="1" width="${shotW - 2}" height="${visible + radius}" rx="${radius}" fill="none" stroke="${INK}" stroke-opacity="0.25" stroke-width="2"/>
</svg>`);

  return sharp(text)
    .composite([
      { input: logo, left: 72, top: 64 },
      { input: shot, left: 300, top: shotTop },
      { input: border, left: 300, top: shotTop },
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

// Run as a script (npm run gen:og); imported by the test, it only exports.
if (process.argv[1]?.endsWith("og-image.ts")) {
  const out = join(web, "public/og.png");
  ogImage().then((png) => writeFileSync(out, png)).then(() => console.log(`wrote ${out}`));
}
