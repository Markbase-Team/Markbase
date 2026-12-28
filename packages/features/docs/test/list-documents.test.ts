import { expect, it, vi } from "vitest";

// The database answers at most 1,000 rows, whatever is asked.
const ROWS = Array.from({ length: 2_300 }, (_, i) => ({ id: `d${i}`, tab_group_id: `g${i}`, position: 0, updated_at: String(10_000 + i) }));
vi.mock("@markbase/server/supabase", () => {
  const query = (rows = ROWS): object => ({
    select: () => query(rows),
    is: () => query(rows),
    order: () => query(rows),
    range: (from: number, to: number) => query(rows.slice(from, to + 1)),
    then: (done: (a: object) => void) => done({ data: rows.slice(0, 1_000), error: null }),
  });
  return { supabase: { schema: () => ({ rpc: () => query() }) } };
});

it("lists every document of a big vault, the newest first", async () => {
  const { listDocumentsForUser } = await import("../src/server/documents");
  const docs = await listDocumentsForUser("u1", "v1");
  expect(docs).toHaveLength(2_300);
  expect(docs[0].id).toBe("d2299");
});
