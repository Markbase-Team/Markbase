import { describe, it, expect } from "vitest";
import { documentIdFromPath, documentPath, documentUrl, SHARED_SCOPE } from "../src/document-url";

describe("where a document opens", () => {
  it("is a path under the documents surface, focused on a vault when one is named", () => {
    expect(documentPath("d1", "v1")).toBe("/dashboard/documents/d1?vault=v1");
    expect(documentPath("d1")).toBe("/dashboard/documents/d1");
    expect(documentPath(null, SHARED_SCOPE)).toBe("/dashboard/documents?vault=shared");
    expect(documentPath(null)).toBe("/dashboard/documents");
  });

  it("is a full link on whichever instance holds it", () => {
    expect(documentUrl("https://markbase.so/", "d1", "v1")).toBe("https://markbase.so/dashboard/documents/d1?vault=v1");
    expect(documentUrl("http://localhost:3100", "d1")).toBe("http://localhost:3100/dashboard/documents/d1");
  });

  it("reads the id back from a path it made, and from nothing else", () => {
    expect(documentIdFromPath(documentPath("d1"))).toBe("d1");
    expect(documentIdFromPath("/dashboard/documents")).toBeNull();
    expect(documentIdFromPath("/docs/d1")).toBeNull();
    expect(documentIdFromPath("/")).toBeNull();
  });
});
