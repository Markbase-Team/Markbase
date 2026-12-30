import { describe, expect, it } from "vitest";
import { dreamForReaders } from "../src/docs/dream-reader";
import { filledFolder, filledPath, filledWithout, folderLabel, isFilledIn, isTemplate, READY_MADE, readByDream } from "../src/docs";
import { splitFrontmatter } from "../src/docs/markdown";

// Files people lay out for the dream to fill in (templates.ts).

describe("where a template is", () => {
  it("is in a _template folder, and its file goes in the folder around it", () => {
    expect([isTemplate("Wiki/_template/A.md"), isTemplate("_template/sub/A.md"), isTemplate("Wiki/my_template/A.md"), isTemplate("Wiki/_template.md"), isTemplate(null)]).toEqual([true, true, false, false, false]);
    expect([filledPath("Wiki/_template/sub/A.md"), filledPath("_template/A.md")]).toEqual(["Wiki/sub/A.md", "A.md"]);
    expect([filledFolder("Team/Wiki/_template/A.md"), filledFolder("_template/A.md"), filledFolder("_template/Runbooks/Deploy.md"), filledFolder("Wiki/_template/Runbooks/A.md")]).toEqual(["Team/Wiki", "", "Runbooks", "Wiki/Runbooks"]);
    expect(["Knowledge/Wiki/Runbooks", "Wiki", "", "Knowledge"].map(folderLabel)).toEqual(["Wiki/Runbooks", "Wiki", "This vault", "Knowledge"]);
  });

  it("is filled in only where the dream may read, and is no document to it", () => {
    expect([isFilledIn("Wiki/_template/A.md", "personal"), isFilledIn("Private/_template/A.md", "personal"), isFilledIn("Wiki/_template/A.md", "team"), isFilledIn("Knowledge/Wiki/_template/A.md", "team")]).toEqual([true, false, false, true]);
    expect([isFilledIn("Wiki/_template/{customer}.md", "personal"), isFilledIn("Wiki/A.md", "personal"), isFilledIn(null, "personal")]).toEqual([false, false, false]);
    expect([readByDream("Wiki/_template/A.md", "personal"), readByDream("Wiki/A.md", "personal"), readByDream("Private/A.md", "personal")]).toEqual([false, true, false]);
  });
});

describe("a filled file without some documents", () => {
  const line = (id: string) => `- Said. [D](${id}): "Said."`;

  it("keeps its headings, and says where nothing is left", () => {
    const text = `---\ntype: a\n---\n\n## One\n\n- Not accepted yet: the line below.\n${line("gone")}\n\n## Two\n\n${line("gone")}\n${line("here")}\n\n## Three\n\nMine.`;
    expect(filledWithout(text, ["gone"])).toBe(`---\ntype: a\n---\n\n## One\n\nNothing found yet.\n\n## Two\n\n${line("here")}\n\n## Three\n\nMine.`);
    expect(filledWithout(text, ["other"])).toBe(text);
    expect(filledWithout(`## 套餐\n\n${line("gone")}`, ["gone"])).toBe("## 套餐\n\n还没有找到相关内容。");
  });

  it("shows a reader outside no section that is still to be written", () => {
    const page = "Nothing found yet.\n\n## Plans\n\n- Free.\n\n## Billing\n\nNothing found yet.\n\n## Trial\n\n- 14 days.";
    expect(dreamForReaders(page, () => null).text.replace(/\n{2,}/g, "\n\n").trim()).toBe("## Plans\n\n- Free.\n\n## Trial\n\n- 14 days.");
  });
});

it("has folders to start from, each file with headings and what belongs under them", () => {
  for (const { files } of READY_MADE) {
    for (const { title, content } of files) {
      const { frontmatter, body } = splitFrontmatter(content);
      expect(["team", "outside"], title).toContain(frontmatter?.readers);
      expect(body.trim()).toMatch(/^> [^\n]+\n(\n## [^\n]+\n\n> [^\n]+\n?)+$/);
    }
  }
});
