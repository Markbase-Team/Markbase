import { describe, expect, it, vi } from "vitest";
import { docGet } from "../src/ui/doc-get";

// The editor and the sidebar both want a document's images as it opens.

describe("docGet", () => {
  it("shares a request that is on its way, and asks again after it", async () => {
    const docFetch = vi.fn(async () => Response.json({ n: docFetch.mock.calls.length }));
    const both = await Promise.all([docGet(docFetch, "/a"), docGet(docFetch, "/a"), docGet(docFetch, "/b")]);
    expect(both).toEqual([{ n: 1 }, { n: 1 }, { n: 2 }]);
    expect(await docGet(docFetch, "/a")).toEqual({ n: 3 });
  });

  it("fails for everyone who waited, and leaves nothing behind", async () => {
    const docFetch = vi.fn(async () => new Response("{}", { status: 500 }));
    const both = await Promise.allSettled([docGet(docFetch, "/a"), docGet(docFetch, "/a")]);
    expect(both.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(docFetch).toHaveBeenCalledTimes(1);
    docFetch.mockResolvedValueOnce(Response.json("ok"));
    expect(await docGet(docFetch, "/a")).toBe("ok");
  });
});
