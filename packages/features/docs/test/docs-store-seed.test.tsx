// @vitest-environment jsdom
import "./ui/setup";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { docJsonIsValid } from "@markbase/shared/docs";
import { DocsStoreProvider, seedLocalWorkspace, useDocsStore } from "../src/ui/docs-store";

// A document this machine already holds opens at once, read-only, on an empty
// first frame that its local CRDT then fills.

describe("seedLocalWorkspace", () => {
  it("opens a local document read-only on a valid empty frame", () => {
    seedLocalWorkspace("d1", { vaultId: "v1", title: "Plan", path: "plan.md" });
    const { result } = renderHook(() => useDocsStore(), { wrapper: DocsStoreProvider });
    const entry = result.current.get("d1");
    if (entry?.status !== "ready") throw new Error("not ready");
    expect(entry.data).toMatchObject({ provisional: true, capability: "viewer", vaultId: "v1", path: "plan.md" });
    expect(entry.data.tabDocs).toHaveLength(1);
    expect(docJsonIsValid(entry.data.tabDocs[0].doc_json)).toBe(true);
  });
});
