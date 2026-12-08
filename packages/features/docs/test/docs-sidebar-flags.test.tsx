// @vitest-environment jsdom
import "./ui/setup";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FlagKind, FlaggedDoc } from "@markbase/shared/docs";
import { fakeNavigation, withNavigation, withPorts } from "./ui/fakes";

// The documents sidebar with flags: the flagged list above the tree, the tree
// folded under it while something needs a look, and each flagged document
// marked in the tree. The tree's data and the flags are canned; what is under
// test is what the sidebar and the tree do with them.

let flagged: FlaggedDoc[] = [];
const useVaultFlags = vi.fn((_vault: string | null, _key?: number) => ({ docs: flagged, byDoc: new Map<string, FlagKind[]>(flagged.map((d) => [d.docId, d.kinds])) }));
vi.mock("../src/ui/use-vault-flags", () => ({ useVaultFlags: (vault: string | null, key?: number) => useVaultFlags(vault, key) }));
// Nothing is remembered between tests: every sidebar starts as it would for a first visit.
vi.mock("../src/ui/use-tree-fold", async () => {
  const React = await import("react");
  return { useTreeFold: (_vault: string | null, openByDefault: boolean) => React.useState(openByDefault) };
});
vi.mock("../src/ui/vault-switcher", () => ({ VaultSwitcher: () => null }));
vi.mock("../src/ui/doc-search", () => ({ DocSearchResults: () => <div data-testid="search-stub" /> }));
vi.mock("@markbase/ui/prompt-dialog", () => ({ usePrompt: () => async () => null }));
const LIST = {
  docs: [
    { id: "d1", title: "Doc types v2", path: "Doc types v2.md", version: 1, updated_at: "2026-12-01T00:00:00Z", excerpt: "" },
    { id: "d2", title: "Launch Post", path: "Launch Post.md", version: 1, updated_at: "2026-12-01T00:00:00Z", excerpt: "" },
  ],
};
vi.mock("../src/ui/doc-list-fetch", () => ({
  peekDocList: () => LIST,
  fetchDocList: async () => LIST,
  refreshDocList: async () => LIST,
  invalidateDocLists: () => {},
  subscribeDocLists: () => () => {},
}));

const { DocsSidebar } = await import("../src/ui/docs-sidebar");
const { VaultTree } = await import("../src/ui/vault-tree");

function draw(over: Partial<Parameters<typeof DocsSidebar>[0]> = {}) {
  const onOpenDoc = vi.fn();
  render(
    withNavigation(
      fakeNavigation(),
      withPorts(
        {},
        <DocsSidebar vaults={[]} focusedVaultId="v1" treeVersion={3} loadingVaults={false} searching={false} onExitSearch={() => {}} onFocus={() => {}} onOpenDoc={onOpenDoc} onNewVault={() => {}} onRenamed={() => {}} onDeleted={() => {}} onUnmounted={() => {}} {...over} />,
      ),
    ),
  );
  return { onOpenDoc };
}
const treeToggle = () => screen.queryByRole("button", { name: "All documents" });

beforeEach(() => {
  flagged = [];
  useVaultFlags.mockClear();
});

describe("DocsSidebar with flags", () => {
  it("is the plain tree when nothing is flagged", () => {
    draw();
    expect(useVaultFlags).toHaveBeenCalledWith("v1", 3);
    expect(screen.queryByTestId("flagged-docs")).toBeNull();
    expect(treeToggle()).toBeNull();
    expect(screen.getByText("Launch Post")).not.toBeNull();
    expect(screen.queryByRole("img", { name: /Flagged/ })).toBeNull();
  });

  it("puts what needs a look on top and folds the rest under it, until it is opened", () => {
    flagged = [{ docId: "d1", title: "Doc types v2", kinds: ["conflict"] }];
    const { onOpenDoc } = draw();
    expect(screen.getByTestId("flagged-docs")).not.toBeNull();
    expect(treeToggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Launch Post")).toBeNull();

    fireEvent.click(screen.getByText("Doc types v2"));
    expect(onOpenDoc).toHaveBeenCalledWith("d1", "Doc types v2", "current");

    fireEvent.click(treeToggle()!);
    expect(treeToggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Launch Post")).not.toBeNull();
    // The flagged document is marked in the tree too; the other is not.
    expect(screen.getAllByRole("img", { name: "Flagged: Conflict" })).toHaveLength(2);
    fireEvent.click(treeToggle()!);
    expect(screen.queryByText("Launch Post")).toBeNull();
  });

  it("leaves the tree open when the flagged documents are only unchecked", () => {
    flagged = [{ docId: "d2", title: "Launch Post", kinds: ["unchecked"] }];
    draw();
    expect(treeToggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("img", { name: "Flagged: Unchecked" })).not.toBeNull();
  });

  it("shows neither while searching", () => {
    flagged = [{ docId: "d1", title: "Doc types v2", kinds: ["conflict"] }];
    draw({ searching: true });
    expect(screen.queryByTestId("flagged-docs")).toBeNull();
    expect(treeToggle()).toBeNull();
  });
});

describe("VaultTree marks", () => {
  it("marks a flagged document on the page variant too, and none without marks", () => {
    const marks = new Map<string, FlagKind[]>([["d2", ["outdated", "unchecked"]]]);
    const { unmount } = render(withNavigation(fakeNavigation(), withPorts({}, <VaultTree vaultId="v1" onOpenDoc={() => {}} marks={marks} />)));
    expect(screen.getByRole("img", { name: "Flagged: Outdated, Unchecked" }).className).toContain("mr-2");
    unmount();
    render(withNavigation(fakeNavigation(), withPorts({}, <VaultTree vaultId="v1" onOpenDoc={() => {}} />)));
    expect(screen.queryByRole("img", { name: /Flagged/ })).toBeNull();
  });
});
