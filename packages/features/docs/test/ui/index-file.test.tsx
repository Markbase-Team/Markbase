// @vitest-environment jsdom
import "./setup";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INDEX_PATH } from "@markbase/shared/docs";

// A vault's index looks like no other file, and is for the vault's own people
// and agents: nothing offers to share or publish it.

vi.mock("../../src/ui/publish-button", () => ({ PublishDialog: () => null, publishLabel: () => "Publish to web", usePublish: () => ({ status: { published: false, url: null } }) }));
vi.mock("../../src/ui/knowledge-button", () => ({ KnowledgeButton: () => null }));

import { DocActionSet } from "../../src/ui/doc-action-set";
import { DocIcon } from "../../src/ui/doc-icon";

afterEach(cleanup);

describe("a vault's index", () => {
  it("has an icon of its own among the files the dream wrote", () => {
    render(<><DocIcon path={INDEX_PATH} /><DocIcon path="dream/pricing.md" /><DocIcon path="__index__.md" /></>);
    expect([screen.getAllByTestId("index-icon").length, screen.getAllByTestId("dream-logo").length]).toEqual([1, 1]);
  });

  it.each([[INDEX_PATH, false], ["dream/pricing.md", true]])("%s can be shared and published: %s", (path, offered) => {
    render(<DocActionSet isOwner docId="d1" tabDocs={[]} title="T" editable canComment onOpenShare={() => undefined} path={path} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Document actions" }), { key: "Enter" });
    expect([screen.queryByText("Share") !== null, screen.queryByText("Publish to web") !== null]).toEqual([offered, offered]);
    expect(screen.getByText("Download")).toBeTruthy();
  });
});
