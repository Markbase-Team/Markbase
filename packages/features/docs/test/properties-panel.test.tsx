// @vitest-environment jsdom
import "./ui/setup";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { docExtensions, docJsonToMarkdown, markdownToDoc, type DocJSON, type FieldWarning } from "@markbase/shared/docs";
import type { DocStatusAnswer } from "../src/ui/use-doc-status";

// The Properties panel over a real editor: Markbase's fields first, each with
// its own input (a choice field offers only Markbase's choices), then the
// team's, typed by their values; a warning beside the
// field it is about; the chips the collapsed header sums the document up in.

let warnings: FieldWarning[];
vi.mock("../src/ui/use-doc-status", () => ({
  useDocStatus: (): { available: boolean; status: DocStatusAnswer | null } => ({
    available: true,
    status: { fields: { type: "doc", status: "stable", superseded_by: null, owner: null, audience: "both", covers: [], review_by: null }, warnings, last_meaningful_change: null, trust: "unverified", current_confirmations: [], needs_review: false },
  }),
}));

const { PropertiesPanel, fieldKind, summaryChips } = await import("../src/ui/properties-panel");

const MD = "---\nseverity: sev1\ntype: runbook\nservice: api\nstatus: stable\ncovers:\n  - src/api/**\nreview_by: 2026-12-15\ndone: false\nretries: 3\ntags:\n  - oncall\n---\n\n# API\n";

let editor: Editor;
function mount(markdown = MD, editable = true) {
  editor = new Editor({ extensions: docExtensions, content: markdownToDoc(markdown).toJSON() });
  return render(<PropertiesPanel editor={editor} editable={editable} docId="doc_1" />);
}
const markdown = () => docJsonToMarkdown(editor.getJSON() as DocJSON);
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const rows = () => [...screen.getByTestId("properties-panel").querySelectorAll("[data-testid^=field-]")].map((n) => n.getAttribute("data-testid")!.slice("field-".length));

beforeEach(() => {
  warnings = [];
});

describe("fieldKind and summaryChips", () => {
  it("picks the input from the field's meaning first, then from its value", () => {
    expect(fieldKind("status", "stable")).toBe("select");
    expect(fieldKind("audience", "x")).toBe("select");
    expect(fieldKind("covers", "src/**")).toBe("paths");
    expect(fieldKind("owner", "Sam")).toBe("person");
    expect(fieldKind("superseded_by", "[[x]]")).toBe("link");
    expect(fieldKind("review_by", "")).toBe("date");
    expect(fieldKind("due", "2026-12-01")).toBe("date");
    expect(fieldKind("done", true)).toBe("checkbox");
    expect(fieldKind("retries", 3)).toBe("number");
    expect(fieldKind("tags", ["a"])).toBe("tags");
    expect(fieldKind("service", "api")).toBe("text");
    expect(fieldKind("meta", { a: 1 })).toBe("text");
  });

  it("sums a document up: type, a status worth a word, the review date, the owner, the rest counted", () => {
    expect(summaryChips({ type: "runbook", status: "stable", review_by: "2026-12-15", owner: "human:u1", service: "api", severity: "sev1" })).toEqual(["runbook", "review Dec 15", "u1", "+2"]);
    expect(summaryChips({ status: "deprecated", owner: "Sam", review_by: "soon" })).toEqual(["deprecated", "review soon", "Sam"]);
    expect(summaryChips({})).toEqual([]);
  });
});

describe("PropertiesPanel", () => {
  it("shows Markbase's fields first, in their order, then the team's", () => {
    mount();
    expect(rows()).toEqual(["type", "status", "covers", "review_by", "severity", "service", "done", "retries", "tags"]);
    expect(screen.getByText("Yours")).not.toBeNull();
    // The fields not set yet are offered, in order.
    expect(screen.getAllByRole("button", { name: /^\+ / }).map((b) => b.textContent)).toEqual(["+ owner", "+ audience", "+ superseded_by"]);
  });

  it("gives each field the input its meaning calls for", () => {
    mount();
    const status = within(screen.getByTestId("field-status")).getByRole("combobox") as HTMLSelectElement;
    expect([...status.options].map((o) => o.value)).toEqual(["draft", "stable", "deprecated"]);
    expect(within(screen.getByTestId("field-covers")).getByText("src/api/**").className).toContain("font-mono");
    expect(within(screen.getByTestId("field-review_by")).getByDisplayValue("2026-12-15").getAttribute("type")).toBe("date");
    expect((within(screen.getByTestId("field-done")).getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    expect(within(screen.getByTestId("field-retries")).getByDisplayValue("3").getAttribute("type")).toBe("number");
    expect(within(screen.getByTestId("field-tags")).getByText("#oncall")).not.toBeNull();
  });

  it("writes each kind of value back as that kind", () => {
    mount();
    fireEvent.change(within(screen.getByTestId("field-status")).getByRole("combobox"), { target: { value: "deprecated" } });
    fireEvent.click(within(screen.getByTestId("field-done")).getByRole("checkbox"));
    const retries = within(screen.getByTestId("field-retries")).getByDisplayValue("3");
    fireEvent.change(retries, { target: { value: "5" } });
    fireEvent.blur(retries);
    fireEvent.change(within(screen.getByTestId("field-review_by")).getByDisplayValue("2026-12-15"), { target: { value: "2027-01-02" } });
    const service = within(screen.getByTestId("field-service")).getByDisplayValue("api");
    fireEvent.change(service, { target: { value: "billing" } });
    fireEvent.keyDown(service, { key: "Enter" });
    const md = markdown();
    expect(md).toContain("status: deprecated");
    expect(md).toContain("done: true");
    expect(md).toContain("retries: 5");
    expect(md).toContain("review_by: 2027-01-02");
    expect(md).toContain("service: billing");
  });

  it("adds and removes paths and tags, and clears a number", () => {
    mount();
    const covers = screen.getByTestId("field-covers");
    const input = within(covers).getByPlaceholderText("Add a path");
    fireEvent.change(input, { target: { value: "src/billing/**" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(markdown()).toContain("- src/billing/**");
    fireEvent.click(within(screen.getByTestId("field-covers")).getByRole("button", { name: "Remove src/api/**" }));
    expect(markdown()).not.toContain("src/api/**");
    fireEvent.change(within(screen.getByTestId("field-tags")).getByPlaceholderText("Add"), { target: { value: "  " } });
    fireEvent.keyDown(within(screen.getByTestId("field-tags")).getByPlaceholderText("Add"), { key: "Enter" });
    expect(markdown()).toContain("- oncall");
    const retries = within(screen.getByTestId("field-retries")).getByDisplayValue("3");
    fireEvent.change(retries, { target: { value: "" } });
    fireEvent.blur(retries);
    expect(markdown()).toContain("retries: null");
  });

  it("adds a core field with its default, a team field by name, and removes a field", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "+ audience" }));
    expect(markdown()).toContain("audience: both");
    fireEvent.click(screen.getByRole("button", { name: "+ owner" }));
    expect(markdown()).toMatch(/owner: ['"]{2}/);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const name = screen.getByPlaceholderText("Property name");
    fireEvent.change(name, { target: { value: "oncall" } });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(markdown()).toMatch(/oncall: ['"]{2}/);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByPlaceholderText("Property name"), { target: { value: "type" } });
    fireEvent.keyDown(screen.getByPlaceholderText("Property name"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Remove severity" }));
    expect(markdown()).not.toContain("severity");
  });

  it("offers only Markbase's choices for a choice field: a value outside them leaves it unset until one is picked", () => {
    mount("---\nstatus: current\nverified: yes\n---\n\n# A\n");
    const status = screen.getByTestId("field-status");
    const select = within(status).getByRole("combobox") as HTMLSelectElement;
    expect(select.value).toBe("");
    expect([...select.options].map((o) => o.text)).toEqual(["Pick one", "draft", "stable", "deprecated"]);
    expect(text(status)).not.toContain("isn't one of");
    expect(markdown()).toContain("status: current");
    fireEvent.change(select, { target: { value: "draft" } });
    expect(markdown()).toContain("status: draft");
    expect([...(within(status).getByRole("combobox") as HTMLSelectElement).options].map((o) => o.text)).toEqual(["draft", "stable", "deprecated"]);
    expect(rows()).toEqual(["status", "verified"]);
  });

  it("shows a warning beside the field it is about", () => {
    warnings = [{ field: "superseded_by", message: "`superseded_by` only means something with `status: deprecated`." }];
    mount("---\nstatus: stable\nsuperseded_by: '[[Newer]]'\n---\n\n# A\n");
    expect(text(screen.getByTestId("field-superseded_by"))).toContain("only means something with");
    expect(text(screen.getByTestId("field-status"))).not.toContain("only means something with");
  });

  it("sums the document up in chips when collapsed, and shows nothing to a reader of an empty document", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Properties/ }));
    expect(screen.getByText("runbook")).not.toBeNull();
    expect(screen.getByText("review Dec 15")).not.toBeNull();
    expect(screen.getByText("+5")).not.toBeNull();
    expect(screen.queryByTestId("field-type")).toBeNull();
    editor.destroy();
    const { container } = mount("# Just text\n", false);
    expect(container.querySelector("[data-testid=properties-panel]")).toBeNull();
  });

  it("takes a value an agent set while a field is shown, and gives a reader no inputs", () => {
    const { unmount } = mount();
    act(() => {
      editor.commands.command(({ tr, state }) => {
        const first = state.doc.firstChild!;
        tr.setNodeMarkup(0, undefined, { data: { ...(first.attrs.data as Record<string, unknown>), service: "payments" } });
        return true;
      });
    });
    expect(within(screen.getByTestId("field-service")).getByDisplayValue("payments")).not.toBeNull();
    editor.destroy();
    unmount();
    mount(MD, false);
    expect(screen.queryByRole("button", { name: /^\+ / })).toBeNull();
    expect((within(screen.getByTestId("field-service")).getByDisplayValue("api") as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Remove service" })).toBeNull();
  });

  it("reads a front matter node with no data as empty, and asks for no status without a document id", () => {
    editor = new Editor({ extensions: docExtensions, content: { type: "doc", content: [{ type: "frontmatter", attrs: { data: null } }, { type: "paragraph" }] } });
    render(<PropertiesPanel editor={editor} editable />);
    expect(rows()).toEqual([]);
    expect(screen.getAllByRole("button", { name: /^\+ / })).toHaveLength(7);
  });

  it("shows a single path written as text as one chip", () => {
    mount("---\ncovers: src/api/**\n---\n\n# A\n");
    expect(within(screen.getByTestId("field-covers")).getByText("src/api/**").className).toContain("font-mono");
  });

  it("removes the front matter block entirely when the last field goes", () => {
    mount("---\nonly: one\n---\n\n# A\n");
    fireEvent.click(screen.getByRole("button", { name: "Remove only" }));
    expect(markdown()).not.toContain("---");
  });
});
