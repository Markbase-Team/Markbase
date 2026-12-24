import { answerFailure } from "@markbase/shared/failure";
import type { ConflictChoice, DocConflict } from "@markbase/shared/docs";
import { atLeast, conflictsOf, openConflict, settleConflict, type ConflictOf } from "../server";
import { requireDocCapability } from "./actor";
import { endpoint, type AllowedOnDoc } from "./define";
import { json } from "./respond";

// The places another document contradicts this one, marked in its text until
// a person says which stands. Both documents are shown side by side, so both
// must be the caller's to open.

/** A conflict as the caller may see it: null when they cannot open the other document. */
async function shown(req: Request, conflict: ConflictOf, auth: AllowedOnDoc): Promise<DocConflict | null> {
  const there = await requireDocCapability(req, conflict.other.docId, "viewer");
  if (!there.ok) return null;
  const [here, away] = [atLeast(auth.capability, "editor"), atLeast(there.capability, "editor")];
  const choices: ConflictChoice[] = [];
  if (here && away && conflict.other.correction !== null) choices.push("this");
  if (here && conflict.mine.correction !== null) choices.push("other");
  if (here) choices.push("both");
  return {
    id: conflict.id,
    quote: conflict.mine.quote,
    reason: conflict.reason,
    other: { id: there.doc.id, title: there.doc.title, quote: conflict.other.quote },
    newer: conflict.newer,
    choices,
  };
}

// GET — the document's open conflicts.
export const conflictsEndpoint = endpoint({
  id: "docs_conflicts",
  method: "GET",
  path: "/docs/:id/conflicts",
  capability: "viewer",
  scope: "read",
  summary: "Where another document contradicts this one",
  humanOnly: true,
  why: "What the editor marks in the text, for a person to choose from.",
}, async (req, { id }, auth) => {
  try {
    const all = await Promise.all((await conflictsOf(id)).map((c) => shown(req, c, auth)));
    return json({ conflicts: all.filter((c) => c !== null) } satisfies { conflicts: DocConflict[] });
  } catch (e) {
    return answerFailure("docs_conflicts", e);
  }
});

const CHOICES: readonly string[] = ["this", "other", "both"] satisfies ConflictChoice[];
const isChoice = (v: string | undefined): v is ConflictChoice => v !== undefined && CHOICES.includes(v);

// POST { id, keep } — say which side stands. The other document's text follows.
export const settleConflictEndpoint = endpoint({
  id: "docs_settleConflict",
  method: "POST",
  path: "/docs/:id/conflicts",
  capability: "editor",
  scope: "write",
  summary: "Say which side of a conflict stands",
  humanOnly: true,
  why: "Which document is right is a person's to say.",
}, async (req, { id }, auth) => {
  let body: { id?: string; keep?: string } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (typeof body.id !== "string" || !isChoice(body.keep)) return json({ error: "Say which conflict, and what to keep: this, other or both." }, 400);
  if (!("userId" in auth.actor)) return json({ error: "Sign in to choose." }, 403);
  const moved = json({ error: "The text changed while you looked." }, 409);
  try {
    const conflict = await openConflict(id, body.id);
    const seen = conflict && (await shown(req, conflict, auth));
    if (!conflict || !seen) return moved;
    if (!seen.choices.includes(body.keep)) return json({ error: "You can't make that change here. Open the other document instead." }, 403);
    return (await settleConflict(conflict, body.keep, auth.actor)) ? json({ ok: true }) : moved;
  } catch (e) {
    return answerFailure("docs_settleConflict", e);
  }
});
