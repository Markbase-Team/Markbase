// @vitest-environment jsdom
import "./ui/setup";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { docExtensions, docJsonToMarkdown, markdownToDoc, type DocJSON, type FieldWarning } from "@markbase/shared/docs";
import type { DocStatusAnswer } from "../src/ui/use-doc-status";
import type { VaultKnown } from "@markbase/shared/docs";

// The Properties panel over a real editor: Markbase's fields first, each with
// its own input (a choice field offers only Markbase's choices), then the
// team's, typed by their values; a warning beside the
// field it is about; the chips the collapsed header sums the document up in.

let warnings: FieldWarning[];
/** What the vault's connections have seen, by vault id; a document outside a vault is offered nothing. */
let known: VaultKnown;
vi.mock("../src/ui/use-vault-known", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/ui/use-vault-known")>()),
  useVaultKnown: (vaultId: string | null | undefined) => (vaultId ? known : { repository: null, paths: [], services: [] }),
}));
vi.mock("../src/ui/use-doc-status", () => ({
  useDocStatus: (): { available: boolean; status: DocStatusAnswer | null } => ({
    available: true,
    status: { fields: { type: "doc", status: "stable", superseded_by: null, owner: null, audience: "both", covers: [], review_by: null }, warnings, last_meaningful_change: null, trust: "unverified", current_confirmations: [], needs_review: false },
  }),
}));

const { PropertiesPanel, fieldKind, summaryChips } = await import("../src/ui/properties-panel");

const MD = "---\nseverity: sev1\ntype: runbook\nservice: api\nstatus: stable\ncovers:\n  - src/api/**\nreview_by: 2026-12-15\ndone: false\nretries: 3\ntags:\n  - oncall\n---\n\n# API\n";

let editor: Editor;
function mount(markdown = MD, editable = true, vaultId: string | null = "vault_1") {
  editor = new Editor({ extensions: docExtensions, content: markdownToDoc(markdown).toJSON() });
  return render(<PropertiesPanel editor={editor} editable={editable} docId="doc_1" vaultId={vaultId} />);
}
const markdown = () => docJsonToMarkdown(editor.getJSON() as DocJSON);
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const rows = () => [...screen.getByTestId("properties-panel").querySelectorAll("[data-testid^=field-]")].map((n) => n.getAttribute("data-testid")!.slice("field-".length));

beforeEach(() => {
  warnings = [];
  known = { repository: null, paths: [], services: [] };
});

// An editor left open looks at the page once more, 20 ms after its last change:
// after the last test there is no page, and the whole run fails.
afterEach(() => {
  if (!editor?.isDestroyed) editor?.destroy();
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
    expect(fieldKind("service", "api")).toBe("service");
    expect(fieldKind("meta", { a: 1 })).toBe("text");
  });

  it("sums a document up: type, a status worth a word, the review date, the owner, the rest counted", () => {
    expect(summaryChips({ type: "runbook", status: "stable", review_by: "2026-12-15", owner: "human:u1", service: "api", severity: "sev1" })).toEqual(["runbook", "review Dec 15", "u1", "+2"]);
    expect(summaryChips({ status: "deprecated", owner: "Sam", review_by: "soon" })).toEqual(["deprecated", "review soon", "Sam"]);
    expect(summaryChips({})).toEqual([]);
  });
});

describe("PropertiesPanel", () => {
  it("takes one line on a document with no properties, until it is opened", () => {
    mount("# A\n");
    expect(screen.queryByRole("button", { name: "+ status" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add properties" }));
    fireEvent.click(screen.getByRole("button", { name: "+ status" }));
    expect(markdown()).toContain("status: stable");
    expect(rows()).toEqual(["status"]);
  });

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
    fireEvent.change(within(screen.getByTestId("field-service")).getByRole("combobox"), { target: { value: "__add__" } });
    const service = within(screen.getByTestId("field-service")).getByPlaceholderText("Service name");
    fireEvent.change(service, { target: { value: " billing " } });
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
    expect((within(screen.getByTestId("field-service")).getByRole("combobox") as HTMLSelectElement).value).toBe("payments");
    editor.destroy();
    unmount();
    mount(MD, false);
    expect(screen.queryByRole("button", { name: /^\+ / })).toBeNull();
    const service = within(screen.getByTestId("field-service")).getByRole("combobox") as HTMLSelectElement;
    expect(service.disabled).toBe(true);
    expect(service.value).toBe("api");
    // A reader is offered no Add….
    expect([...service.options].map((o) => o.text)).toEqual(["api"]);
    expect(screen.queryByRole("button", { name: "Remove service" })).toBeNull();
  });

  it("offers the services the vault's incidents named, keeps the file's own value as a choice, and takes a new one typed after Add…", () => {
    known = { repository: null, paths: [], services: ["web", "api"] };
    let shown = mount();
    const select = () => within(screen.getByTestId("field-service")).getByRole("combobox") as HTMLSelectElement;
    expect([...select().options].map((o) => o.text)).toEqual(["web", "api", "Add…"]);
    expect(select().value).toBe("api");
    fireEvent.change(select(), { target: { value: "web" } });
    expect(markdown()).toContain("service: web");
    // A value no incident named is still shown and chosen.
    editor.destroy();
    shown.unmount();
    shown = mount("---\nservice: billing\n---\n\n# A\n");
    expect([...select().options].map((o) => o.text)).toEqual(["web", "api", "billing", "Add…"]);
    expect(select().value).toBe("billing");
    // Add… then nothing typed leaves the field alone; Escape too.
    fireEvent.change(select(), { target: { value: "__add__" } });
    const input = () => within(screen.getByTestId("field-service")).getByPlaceholderText("Service name");
    fireEvent.change(input(), { target: { value: "   " } });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(markdown()).toContain("service: billing");
    expect(select().value).toBe("billing");
    fireEvent.change(select(), { target: { value: "__add__" } });
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(select().value).toBe("billing");
    fireEvent.change(select(), { target: { value: "__add__" } });
    fireEvent.blur(input());
    expect(select().value).toBe("billing");
  });

  it("offers + service once the vault's incidents have named one, and unset it reads Pick one", () => {
    known = { repository: null, paths: [], services: ["api"] };
    mount("---\ntype: runbook\n---\n\n# A\n");
    expect(screen.getAllByRole("button", { name: /^\+ / }).map((b) => b.textContent)).toEqual(["+ status", "+ owner", "+ audience", "+ covers", "+ review_by", "+ superseded_by", "+ service"]);
    fireEvent.click(screen.getByRole("button", { name: "+ service" }));
    const select = within(screen.getByTestId("field-service")).getByRole("combobox") as HTMLSelectElement;
    expect(select.value).toBe("");
    expect([...select.options].map((o) => o.text)).toEqual(["Pick one", "api", "Add…"]);
    expect(screen.queryByRole("button", { name: "+ service" })).toBeNull();
  });

  it("offers the paths the vault's changes touched under covers once its GitHub connection names a repository, leaving out the ones already there", () => {
    known = { repository: "acme/api", paths: ["src/api/**", "src/api/errors.ts", "src/web/app.ts"], services: [] };
    let shown = mount();
    const covers = () => screen.getByTestId("field-covers");
    const input = () => within(covers()).getByPlaceholderText("Add a path") as HTMLInputElement;
    const offered = () => [...covers().querySelectorAll("datalist option")].map((o) => o.getAttribute("value"));
    expect(offered()).toEqual(["src/api/errors.ts", "src/web/app.ts"]);
    expect(input().getAttribute("list")).toBe(covers().querySelector("datalist")!.id);
    fireEvent.change(input(), { target: { value: "src/web/app.ts" } });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(markdown()).toContain("- src/web/app.ts");
    expect(offered()).toEqual(["src/api/errors.ts"]);
    // Tags are not paths: no offers there.
    expect(screen.getByTestId("field-tags").querySelector("datalist")).toBeNull();
    // Without a repository the paths are nobody's: nothing offered.
    editor.destroy();
    shown.unmount();
    known = { repository: null, paths: ["src/api/errors.ts"], services: [] };
    shown = mount();
    expect(covers().querySelector("datalist")).toBeNull();
    expect(input().getAttribute("list")).toBeNull();
    // A document outside any vault is offered nothing either.
    editor.destroy();
    shown.unmount();
    known = { repository: "acme/api", paths: ["src/api/errors.ts"], services: ["api"] };
    mount(MD, true, null);
    expect(covers().querySelector("datalist")).toBeNull();
  });

  it("reads a front matter node with no data as empty, and asks for no status without a document id", () => {
    editor = new Editor({ extensions: docExtensions, content: { type: "doc", content: [{ type: "frontmatter", attrs: { data: null } }, { type: "paragraph" }] } });
    render(<PropertiesPanel editor={editor} editable />);
    expect(rows()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Add properties" }));
    expect(screen.getAllByRole("button", { name: /^\+ / })).toHaveLength(7);
  });

  it("shows a single path written as text as one chip, an empty one as none, and a service that isn't text as unset", () => {
    const shown = mount("---\ncovers: src/api/**\n---\n\n# A\n");
    expect(within(screen.getByTestId("field-covers")).getByText("src/api/**").className).toContain("font-mono");
    editor.destroy();
    shown.unmount();
    mount("---\ncovers: ''\nservice: 3\n---\n\n# A\n");
    expect(screen.getByTestId("field-covers").querySelectorAll(".font-mono").length).toBe(0);
    const service = within(screen.getByTestId("field-service")).getByRole("combobox") as HTMLSelectElement;
    expect(service.value).toBe("");
    expect([...service.options].map((o) => o.text)).toEqual(["Pick one", "Add…"]);
  });

  it("removes the front matter block entirely when the last field goes", () => {
    mount("---\nonly: one\n---\n\n# A\n");
    fireEvent.click(screen.getByRole("button", { name: "Remove only" }));
    expect(markdown()).not.toContain("---");
  });
});
