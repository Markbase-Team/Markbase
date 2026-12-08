// @vitest-environment jsdom
import "./ui/setup";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FlaggedDoc } from "@markbase/shared/docs";
import { setActiveDoc } from "../src/ui/active-doc";
import { FlagMarks } from "../src/ui/flag-marks";
import { FlaggedDocs, docsFor } from "../src/ui/flagged-docs";

// "Needs a look" in the sidebar, and the marks that say a document is flagged.

const DOCS: FlaggedDoc[] = [
  { docId: "d1", title: "Doc types v2", kinds: ["conflict", "unchecked"] },
  { docId: "d2", title: "", kinds: ["outdated"] },
  { docId: "d3", title: "Reddit draft", kinds: ["unchecked"] },
];

function draw(docs: FlaggedDoc[] = DOCS) {
  const onOpenDoc = vi.fn();
  render(<FlaggedDocs docs={docs} onOpenDoc={onOpenDoc} />);
  return { onOpenDoc };
}
const titles = () => within(screen.getByRole("list")).getAllByRole("button").map((b) => b.querySelector("span span")?.textContent);

describe("FlagMarks", () => {
  it("draws one mark per kind and names them, or nothing for an unflagged document", () => {
    const { container } = render(<FlagMarks kinds={["conflict", "outdated", "unchecked"]} className="mr-2" />);
    const marks = screen.getByRole("img", { name: "Flagged: Conflict, Outdated, Unchecked" });
    expect(marks.children).toHaveLength(3);
    expect(marks.className).toContain("mr-2");
    expect(marks.children[2].className).toContain("border-dashed");
    container.remove();
    expect(render(<FlagMarks kinds={[]} />).container.innerHTML).toBe("");
  });
});

describe("docsFor", () => {
  it("leaves the merely unchecked out of what needs a look, and narrows to one kind", () => {
    expect(docsFor(DOCS, "attention").map((d) => d.docId)).toEqual(["d1", "d2"]);
    expect(docsFor(DOCS, "unchecked").map((d) => d.docId)).toEqual(["d1", "d3"]);
    expect(docsFor(DOCS, "outdated").map((d) => d.docId)).toEqual(["d2"]);
  });
});

describe("FlaggedDocs", () => {
  it("is not drawn for a vault with nothing flagged", () => {
    draw([]);
    expect(screen.queryByTestId("flagged-docs")).toBeNull();
  });

  it("lists what conflicts or is outdated, with a chip per kind that has any", () => {
    draw();
    expect(titles()).toEqual(["Doc types v2", "Untitled"]);
    expect(screen.getByRole("button", { name: /Needs a look/ }).textContent).toContain("2");
    expect(within(screen.getByRole("group", { name: "Show only" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["Conflicts 1", "Outdated 1", "Unchecked 2"]);
    expect(screen.getByText("Conflict, Unchecked")).not.toBeNull();
  });

  it("narrows to a kind on its chip, and back on the same chip", () => {
    draw();
    const unchecked = screen.getByRole("button", { name: "Unchecked 2" });
    fireEvent.click(unchecked);
    expect(titles()).toEqual(["Doc types v2", "Reddit draft"]);
    expect(unchecked.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Outdated 1" }));
    expect(titles()).toEqual(["Untitled"]);
    fireEvent.click(screen.getByRole("button", { name: "Outdated 1" }));
    expect(titles()).toEqual(["Doc types v2", "Untitled"]);
  });

  it("says so when only unchecked documents are flagged, and still offers them", () => {
    draw([DOCS[2]]);
    expect(screen.getByText("Nothing conflicts or is outdated.")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Unchecked 1" }));
    expect(titles()).toEqual(["Reddit draft"]);
  });

  it("opens a document in this tab, or a new one on a modified or middle click", () => {
    const { onOpenDoc } = draw();
    const row = within(screen.getByRole("list")).getAllByRole("button")[1];
    fireEvent.click(row);
    expect(onOpenDoc).toHaveBeenLastCalledWith("d2", "Untitled", "current");
    fireEvent.click(row, { metaKey: true });
    expect(onOpenDoc).toHaveBeenLastCalledWith("d2", "Untitled", "new");

    // A middle click: no autoscroll, and a new tab. Any other button does neither.
    expect(fireEvent.mouseDown(row, { button: 1 })).toBe(false);
    expect(fireEvent.mouseDown(row, { button: 0 })).toBe(true);
    fireEvent(row, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(onOpenDoc).toHaveBeenLastCalledWith("d2", "Untitled", "new");
    fireEvent(row, new MouseEvent("auxclick", { bubbles: true, button: 2 }));
    expect(onOpenDoc).toHaveBeenCalledTimes(3);
  });

  it("marks the open document, and folds away", () => {
    draw();
    act(() => setActiveDoc("d1"));
    const rows = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(rows[0].getAttribute("aria-current")).toBe("page");
    expect(rows[1].getAttribute("aria-current")).toBeNull();
    act(() => setActiveDoc(null));

    const header = screen.getByRole("button", { name: /Needs a look/ });
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByRole("group", { name: "Show only" })).toBeNull();
  });
});
