import { describe, expect, it } from "vitest";
import { dreamForReaders } from "../src/docs/dream-reader";
import { filledFolder, filledPath, filledWithout, isFilledIn, inKnowledge, isPrivate, isTemplate, READY_MADE } from "../src/docs";
import { splitFrontmatter } from "../src/docs/markdown";

// Files people lay out for the dream to fill in (templates.ts).

describe("where a template is", () => {
  it("is in the dream's Template folder, and its file goes at the same place outside it", () => {
    expect(["dream/Template/A.md", "dream/Template/Runbooks/A.md", "Template/A.md", "Wiki/dream/Template/A.md", "dream/Template.md", "dream/template/A.md", null].map(isTemplate)).toEqual([true, true, false, false, false, false, false]);
    expect(["dream/Template/A.md", "dream/Template/Runbooks/A.md"].map(filledPath)).toEqual(["dream/A.md", "dream/Runbooks/A.md"]);
    expect(["dream/Template/A.md", "dream/Template/Runbooks/Old/A.md"].map(filledFolder)).toEqual(["", "Runbooks/Old"]);
  });

  it("is filled in but for a name in braces, and never over the index", () => {
    expect(["dream/Template/A.md", "dream/Template/{customer}.md", "dream/Template/__index__.md", "dream/A.md", null].map(isFilledIn)).toEqual([true, false, false, false, false]);
  });

  it("is no document to the dream, and the team's in a team's vault", () => {
    expect([inKnowledge("dream/Template/A.md", "personal"), inKnowledge("dream/Template/A.md", "team")]).toEqual([false, false]);
    expect([isPrivate("dream/Template/A.md", "personal"), isPrivate("dream/Template/A.md", "team"), isPrivate("dream/A.md", "team")]).toEqual([false, false, true]);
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

it("has templates to start from, with headings and what belongs under them", () => {
  for (const { title, content } of READY_MADE) {
    const { frontmatter, body } = splitFrontmatter(content);
    expect(["team", "outside"], title).toContain(frontmatter?.readers);
    expect(body.trim()).toMatch(/^> [^\n]+\n(\n## [^\n]+\n\n> [^\n]+\n?)+$/);
  }
});
