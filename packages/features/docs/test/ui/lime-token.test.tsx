// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommentView } from "@markbase/shared/docs";
import type { DocMeta } from "../../src/ui/vault-tree";
import { fakeVaultsPort, withPorts } from "./fakes";
import type { ForksPort, LocalFork } from "../../src/ui/ports";

// The brand's lime on the documents surface comes from the theme's
// --primary: the comment composer and its threads, the local-fork banner,
// the vault-load error's Try again, the open document and the drop targets
// in the vault tree, and Restore on a past version. Each element here wears
// the token class, never the hex.

const LIME_HEX = /#e5ff6e/i;
const classOf = (el: Element | null): string => el?.getAttribute("class") ?? "";

// --- comments ---------------------------------------------------------------
let threads: CommentView[] = [];
vi.mock("../../src/ui/use-doc-comments", () => ({
  useDocComments: () => ({ threads, loading: false, add: () => true, reply: vi.fn(), resolve: vi.fn(), remove: vi.fn() }),
}));
// --- vault tree -------------------------------------------------------------
let listed: DocMeta[] = [];
vi.mock("../../src/ui/doc-list-fetch", () => ({
  fetchDocList: async () => ({ docs: listed }),
  peekDocList: () => undefined,
  subscribeDocLists: () => () => {},
  invalidateDocLists: () => {},
}));
vi.mock("../../src/ui/active-doc", () => ({ useIsActiveDoc: (id: string) => id === "d1", useActiveDocId: () => null }));
vi.mock("@markbase/ui/navigation", () => ({ useNavigation: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("@markbase/ui/prompt-dialog", () => ({ usePrompt: () => vi.fn(async () => null) }));
// --- fork banner ------------------------------------------------------------
vi.mock("@markbase/shared/api-client", () => ({ api: { json: async () => ({ vaults: [{ id: "v1", name: "Work" }] }), request: vi.fn(async () => Response.json({ available: false })) } }));

const { CrdtComments } = await import("../../src/ui/crdt-comments");
const { LocalForkBanner } = await import("../../src/ui/local-fork-banner");
const { VaultLoadError } = await import("../../src/ui/vault-empty-state");
const { VaultTree } = await import("../../src/ui/vault-tree");
const { VersionPreview } = await import("../../src/ui/version-preview");

const thread = (over: Partial<CommentView> = {}): CommentView => ({
  id: "c1",
  parentId: null,
  body: "Which dashboard?",
  authorName: "Sam",
  authorId: "u2", agent: false,
  at: Date.parse("2026-11-30T10:00:00Z"),
  resolved: false,
  quote: "Check the error-rate dashboard.",
  range: { from: 0, to: 10 },
  orphaned: false,
  replies: [],
  ...over,
});

beforeEach(() => {
  threads = [];
  listed = [];
});

describe("CrdtComments", () => {
  it("marks the selection, the Comment button, a live thread's quote and the reply button with the token", () => {
    threads = [thread()];
    render(
      <CrdtComments
        docId="d1"
        canComment
        selection={{ quote: "Roll back the last deploy", from: 1, to: 5, version: 1 }}
        user={{ name: "Jessie", id: "u1" }}
      />
    );
    const panel = screen.getByTestId("crdt-comments");
    expect(classOf(screen.getByText("Roll back the last deploy"))).toContain("border-primary");
    expect(classOf(screen.getByTestId("add-comment"))).toContain("bg-primary");
    expect(classOf(screen.getByTestId("add-comment"))).toContain("text-primary-foreground");
    const quote = screen.getByTitle("Jump to this text");
    expect(classOf(quote)).toContain("border-primary");
    fireEvent.click(within(panel).getByRole("button", { name: "Reply" }));
    const send = screen.getByPlaceholderText("Reply…").parentElement!.querySelector("button")!;
    expect(classOf(send)).toContain("bg-primary");
    expect(classOf(send)).toContain("text-primary-foreground");
    expect(panel.innerHTML).not.toMatch(LIME_HEX);
  });

  it("keeps an orphaned thread's quote out of the lime", () => {
    threads = [thread({ orphaned: true, range: null })];
    render(<CrdtComments docId="d1" canComment={false} selection={null} user={{ name: "Jessie", id: "u1" }} />);
    expect(classOf(screen.getByTitle("The commented text was deleted"))).not.toContain("border-primary");
  });
});

describe("LocalForkBanner", () => {
  it("is tinted with the token, and its Keep a copy is a lime button", async () => {
    const fork: LocalFork = { docId: "d1", path: "Shared/runbook.md", title: "Runbook", since: "2026-11-30T00:00:00Z" };
    const forks: ForksPort = {
      list: async () => [fork],
      compare: async () => null,
      discard: async () => ({ ok: true }),
      keepCopy: async () => ({ ok: true }),
      onChanged: () => () => {},
    };
    render(withPorts({ forks }, <LocalForkBanner docId="d1" />));
    const banner = await screen.findByRole("status");
    expect(classOf(banner)).toContain("border-primary");
    expect(classOf(banner)).toContain("bg-primary/15");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Keep a copy…/ }));
    });
    const keep = await screen.findByRole("button", { name: /^Keep a copy$/ });
    expect(classOf(keep)).toContain("bg-primary");
    expect(classOf(keep)).toContain("text-primary-foreground");
    expect(banner.innerHTML).not.toMatch(LIME_HEX);
  });
});

describe("VaultLoadError", () => {
  it("offers Try again as the accent button", () => {
    const onRetry = vi.fn();
    render(<VaultLoadError onRetry={onRetry} />);
    const retry = screen.getByRole("button", { name: /Try again/ });
    expect(retry.getAttribute("data-variant")).toBe("accent");
    expect(retry.getAttribute("data-size")).toBe("xl");
    expect(classOf(retry)).toContain("rounded-full");
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalled();
  });
});

describe("VaultTree", () => {
  const docs: DocMeta[] = [
    { id: "d1", title: "Runbook", path: "Runbook.md", version: 1, updated_at: "2026-11-30T00:00:00Z" },
    { id: "d2", title: "Deploys", path: "ops/Deploys.md", version: 1, updated_at: "2026-11-30T00:00:00Z" },
  ];

  it("greys the open document, and tints a folder being dropped on and the root as a drop target (a ring in the page)", async () => {
    listed = docs;
    render(withPorts({ vaults: fakeVaultsPort() }, <VaultTree vaultId="v1" onOpenDoc={() => {}} />));
    const open = (await screen.findByText("Runbook")).closest("li")!;
    expect(classOf(open)).toContain("bg-selected");
    fireEvent.dragOver(screen.getByText("ops").closest("div")!);
    expect(classOf(screen.getByText("ops").closest("div"))).toContain("bg-primary/30");
    fireEvent.dragOver(screen.getByText("Runbook").closest("ul")!);
    const list = screen.getByText("Runbook").closest("ul")!;
    expect(classOf(list)).toContain("ring-primary");
    expect(list.outerHTML).not.toMatch(LIME_HEX);
  });

  it("tints the whole list as the root drop target in the sidebar", async () => {
    listed = docs;
    render(withPorts({ vaults: fakeVaultsPort() }, <VaultTree vaultId="v1" variant="sidebar" onOpenDoc={() => {}} />));
    fireEvent.dragOver((await screen.findByText("Runbook")).closest("ul")!);
    expect(classOf(screen.getByText("Runbook").closest("ul"))).toContain("bg-primary/10");
  });
});

describe("VersionPreview", () => {
  it("offers Restore as a lime button", () => {
    render(<VersionPreview title="Version 3" diff={[]} docJson={null} canRestore onBack={() => {}} onRestore={async () => {}} />);
    const restore = screen.getByTestId("preview-restore");
    expect(classOf(restore)).toContain("bg-primary");
    expect(classOf(restore)).toContain("text-primary-foreground");
  });
});
