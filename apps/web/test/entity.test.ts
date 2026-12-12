import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SITE_DEFINITION, SITE_DESCRIPTION, SITE_DISAMBIGUATION, SITE_HEADLINE } from "@/lib/seo";

// One line says what Markbase is, the headline with the description after
// it, and every surface that introduces the product says it in those words:
// search engines and AI models resolve an entity from the same words met in
// many places, and the web had four different sentences for this one. The
// line is SITE_DEFINITION; the files below cannot import it, so this test
// reads them.

const root = join(__dirname, "../../..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("the definition", () => {
  it("is the headline, then the description, with no dashes", () => {
    expect(SITE_DEFINITION).toBe(`${SITE_HEADLINE}. ${SITE_DESCRIPTION}`);
    expect(SITE_DEFINITION).not.toMatch(/—|--/);
  });

  it.each(["README.md", "ONBOARDING.md", "apps/web/content/docs/introduction.md"])("is what %s says Markbase is", (path) => {
    // Markdown wraps lines and JSON escapes nothing in it, so compare on one line.
    const text = read(path).replace(/\s+/g, " ").replace(/\*\*/g, "");
    expect(text).toContain(SITE_DEFINITION);
  });

  it("is the first sentence of the docs introduction and of the README's prose", () => {
    const intro = read("apps/web/content/docs/introduction.md").replace(/\s+/g, " ");
    expect(intro.indexOf(SITE_DEFINITION)).toBe("# Introduction ".length);
    const readme = read("README.md").replace(/\s+/g, " ");
    expect(readme).toContain(`<strong>${SITE_HEADLINE}.</strong>`);
  });

  it("opens the ChatGPT directory's long description", () => {
    const manifest = JSON.parse(read("chatgpt-plugin/plugin.json"));
    expect(manifest.extensions["com.openai"].interface.longDescription.startsWith(`${SITE_DEFINITION} `)).toBe(true);
  });

  // Short fields (the MCP registry allows 100 characters) carry the headline alone.
  it.each([
    "server.json",
    "apps/markbase/package.json",
    "apps/app/package.json",
    ".claude-plugin/marketplace.json",
    "skills/markbase/SKILL.template.md",
    "skills/markbase/SKILL.md",
  ])("names the headline in %s", (path) => {
    expect(read(path)).toContain(SITE_HEADLINE);
  });

  it("opens llms.txt and llms-full.txt", async () => {
    const { GET } = await import("@/app/llms.txt/route");
    expect(await GET().text()).toContain(`\n\n${SITE_DEFINITION}\n\n`);
    const full = await import("@/app/llms-full.txt/route");
    expect(await full.GET().text()).toContain(SITE_DEFINITION);
  });
});

describe("the namesakes", () => {
  it("are three, each named with where it lives", () => {
    for (const other of ["markbase.lukasbach.com", "markbase.xyz", "crates.io"]) {
      expect(SITE_DISAMBIGUATION).toContain(other);
      expect(read("README.md")).toContain(other);
      expect(read("apps/web/content/docs/introduction.md")).toContain(other);
    }
  });
});
