import { documentUrl, SHARED_SCOPE } from "@markbase/shared/document-url";
import { instanceUrlOf } from "@markbase/server/instance-url";

/** What a link needs of a document. */
export interface LinkedDoc {
  id: string;
  vault_id?: string | null;
  owner_id: string;
}

/**
 * The link a person opens this document with, as `url` on every document an
 * agent is given: with only an id, agents made one up and it went nowhere.
 * It opens the document in its vault for whoever is in it (`team`: the reader
 * has it from theirs), and under "Shared with me" for anyone else, whose app
 * does not hold the owner's vault.
 */
export function docLink(req: Request, userId: string | null, doc: LinkedDoc, team = false): string {
  const vault = team || doc.owner_id === userId ? (doc.vault_id ?? null) : SHARED_SCOPE;
  return documentUrl(instanceUrlOf(req.headers, new URL(req.url).origin), doc.id, vault);
}
