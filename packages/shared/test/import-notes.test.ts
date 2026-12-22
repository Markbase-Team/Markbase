import { describe, expect, it } from "vitest";
import { importedNotes, withoutNotionId, withoutNotionLinkIds } from "../src/docs/import-notes";

const ID = "0123456789abcdef0123456789abcdef";
const ID2 = "fedcba9876543210fedcba9876543210";

describe("an Obsidian vault", () => {
  it("keeps its notes at their paths, without the folder's own name or its hidden folders", () => {
    const notes = importedNotes(
      [
        { path: "Work/Home.md", text: "# Home" },
        { path: "Work/Projects/Plan.md", text: "# Plan" },
        { path: "Work/.obsidian/app.md", text: "x" },
        { path: "Work/.trash/Old.md", text: "x" },
        { path: "Work/attachments/a.png", text: "" },
      ],
      "obsidian"
    );
    expect(notes).toEqual([
      { path: "Home.md", title: "Home", content: "# Home" },
      { path: "Projects/Plan.md", title: "Plan", content: "# Plan" },
    ]);
  });

  it("keeps paths as they are when the files share no top folder", () => {
    expect(importedNotes([{ path: "A.md", text: "" }, { path: "b/B.md", text: "" }], "obsidian").map((n) => n.path)).toEqual([
      "A.md",
      "b/B.md",
    ]);
  });
});

describe("a Notion export", () => {
  it("drops the page ids from names and links, and leaves other links alone", () => {
    const notes = importedNotes(
      [
        {
          path: `Wiki ${ID}.md`,
          text: `[Plan](Wiki%20${ID}/Plan%20${ID2}.md) [web](https://x.dev/a%20${ID}.md) [top](#top) [raw](bad%E0%A4%A.md)`,
        },
        { path: `Wiki ${ID}/Plan ${ID2}.md`, text: "# Plan" },
      ],
      "notion"
    );
    expect(notes[0]).toEqual({
      path: "Wiki.md",
      title: "Wiki",
      content: `[Plan](Wiki/Plan.md) [web](https://x.dev/a%20${ID}.md) [top](#top) [raw](bad%25E0%25A4%25A.md)`,
    });
    expect(notes[1].path).toBe("Wiki/Plan.md");
  });

  it("numbers two pages that end up with one path", () => {
    const notes = importedNotes(
      [
        { path: `Notes ${ID}.md`, text: "" },
        { path: `Notes ${ID2}.md`, text: "" },
        { path: `Notes ${"a".repeat(32)}.md`, text: "" },
      ],
      "notion"
    );
    expect(notes.map((n) => n.path)).toEqual(["Notes.md", "Notes 2.md", "Notes 3.md"]);
  });

  it("strips an id at the end of a folder name and before an extension only", () => {
    expect(withoutNotionId(`Team ${ID}`)).toBe("Team");
    expect(withoutNotionId(`Team ${ID}.md`)).toBe("Team.md");
    expect(withoutNotionId("Team abc.md")).toBe("Team abc.md");
    expect(withoutNotionLinkIds("no links")).toBe("no links");
  });
});
