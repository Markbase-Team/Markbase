import { api } from "@markbase/shared/api-client";
import type { docCrdtPool } from "./doc-crdt-pool";

/** For the document to have joined its live channel, and the eye to have found the page. */
const SETTLE_MS = 1_000;

/**
 * Have the agent of a new account's first document make the edit it kept for
 * the tour, in the open document `docId`. Rejects when it could not be made.
 */
export async function playTourEdit(docId: string, pool: Pick<ReturnType<typeof docCrdtPool>, "join" | "release">): Promise<void> {
  const open = pool.join(docId);
  if (!open) return;
  try {
    const { session } = await open;
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    await api.json(`/api/v1/docs/${docId}/tour-edit`, { method: "POST" });
    // The live channel has brought it by now, unless it is down.
    await session.catchUp({ live: true });
  } finally {
    pool.release(docId);
  }
}
