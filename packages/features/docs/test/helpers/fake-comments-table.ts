import type { CommentRow } from "../../src/server/comments";

/** docs.comments as src/server/comments.ts asks it: the rows of a document not moved yet, and marking some as moved. */
export function fakeCommentsTable(rows: () => Partial<CommentRow>[]) {
  return {
    select: () => ({
      eq: (_doc: string, docId: string) => ({
        neq: (_version: string, moved: number) => ({
          order: async () => ({ data: rows().filter((r) => r.doc_id === docId && r.anchor_version !== moved), error: null }),
        }),
      }),
    }),
    update: (set: Partial<CommentRow>) => ({
      in: async (_id: string, ids: string[]) => {
        for (const r of rows()) if (ids.includes(r.id ?? "")) Object.assign(r, set);
        return { error: null };
      },
    }),
  };
}
