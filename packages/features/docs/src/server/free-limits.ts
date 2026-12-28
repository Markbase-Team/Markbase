import { limitsHold, limitsLifted } from "@markbase/server/limits";
import { supabase } from "@markbase/server/supabase";
import { getMarkdown } from "@markbase/shared/docs";
import {
  documentSizeRefusal,
  documentsNotice,
  documentsRefusal,
  fileSizeRefusal,
  FREE_LIMITS,
  LimitReached,
  storageNotice,
  storageRefusal,
} from "@markbase/shared/limits";
import type { Doc as YDoc } from "yjs";
import { dreamsOnFor } from "./dream-runs";

// The free limits on what an account holds: how many documents, how long each
// is, and how much its images and files take. The numbers and the sentences are
// in @markbase/shared/limits.
//
// Each function here is called before something is added, and throws
// LimitReached when it does not fit; the endpoint answers that (define.ts). A
// vault's documents and files count for its owner, whoever adds them. Nothing
// here is asked about what a dream writes, a new account's first documents, a
// document coming back from the trash, or the text a person types or syncs into
// a document that exists: cutting those short would lose something.

type RequestHeaders = Pick<Headers, "get">;

interface Held {
  owner_id: string;
  documents: number;
  bytes: number;
}

/** What the owner of this vault holds. Null when it cannot be told, which stops nobody. */
async function heldBy(vaultId: string): Promise<Held | null> {
  const { data, error } = await supabase.schema("docs").rpc("held_by_owner", { vault: vaultId });
  if (error) {
    console.error("[limits] held_by_owner:", error.message);
    return null;
  }
  return (data as Held[])[0] ?? null;
}

/**
 * Is there room for one more document in this vault, holding `text`? Answers
 * with what to tell whoever makes it, once most of the room is used. How many
 * there may be is limited only for an owner who has dreams.
 */
export async function roomForDocument(headers: RequestHeaders, vaultId: string, userId: string, text = ""): Promise<string | null> {
  if (!limitsHold(headers)) return null;
  const held = await heldBy(vaultId);
  const owner = held?.owner_id ?? userId;
  const own = owner === userId;
  const long = text.length > FREE_LIMITS.documentCharacters;
  const notice = held && documentsNotice(held.documents + 1, own);
  if (!long && !notice) return null;

  if (await limitsLifted(owner)) return null;
  if (long) throw new LimitReached(documentSizeRefusal(text.length));
  if (!held || !(await dreamsOnFor(owner))) return null;
  if (held.documents >= FREE_LIMITS.documents) throw new LimitReached(documentsRefusal(held.documents, own));
  return notice;
}

/** Is there room for this file in the vault? `replaces` is the size of the one it takes the place of. */
export async function roomForFile(
  headers: RequestHeaders,
  vaultId: string,
  userId: string,
  file: { name: string; bytes: number },
  replaces = 0
): Promise<string | null> {
  if (!limitsHold(headers)) return null;
  const held = await heldBy(vaultId);
  const owner = held?.owner_id ?? userId;
  const own = owner === userId;
  const after = (held?.bytes ?? 0) - replaces + file.bytes;
  const refusal =
    file.bytes > FREE_LIMITS.fileBytes
      ? fileSizeRefusal(file)
      : held && after > FREE_LIMITS.storageBytes
        ? storageRefusal(held.bytes, own)
        : null;
  if (!refusal) return storageNotice(after, own);
  if (await limitsLifted(owner)) return null;
  throw new LimitReached(refusal);
}

/**
 * Make a change to a document's text, unless it makes the document longer than
 * one may be. One that is too long already can still be changed.
 *
 * `save` is given the change to make, and makes it (editDocCrdt).
 */
export async function withinDocumentSize<T>(
  headers: RequestHeaders,
  ownerId: string,
  change: (doc: YDoc) => void,
  save: (change: (doc: YDoc) => void) => Promise<T>
): Promise<T> {
  if (!limitsHold(headers)) return save(change);
  try {
    return await save((doc) => {
      const before = getMarkdown(doc).length;
      change(doc);
      const after = getMarkdown(doc).length;
      if (after > FREE_LIMITS.documentCharacters && before <= FREE_LIMITS.documentCharacters) {
        throw new LimitReached(documentSizeRefusal(after));
      }
    });
  } catch (e) {
    if (e instanceof LimitReached && (await limitsLifted(ownerId))) return save(change);
    throw e;
  }
}
