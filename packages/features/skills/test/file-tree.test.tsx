// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileTree, SKILL_MD_ID } from "../src/ui/file-tree";

// A skill's files as a tree: the selected one wears the theme's lime
// (--primary), faintly; the rest only on hover. Clicking a file selects it.

afterEach(() => cleanup());

describe("FileTree", () => {
  it("tints the selected file with the token and selects another on click", () => {
    const onSelect = vi.fn();
    render(
      <FileTree
        entries={[
          { id: SKILL_MD_ID, path: "SKILL.md" },
          { id: "f1", path: "scripts/run.sh" },
        ]}
        selectedId={SKILL_MD_ID}
        onSelect={onSelect}
        onDelete={() => {}}
      />
    );
    const row = (name: string) => screen.getByText(name).closest("button")!.parentElement!;
    expect(row("SKILL.md").className).toContain("bg-primary/25");
    expect(row("run.sh").className).not.toContain("bg-primary");
    expect(document.body.innerHTML).not.toMatch(/#e5ff6e/i);
    fireEvent.click(screen.getByText("run.sh"));
    expect(onSelect).toHaveBeenCalledWith("f1");
  });
});
