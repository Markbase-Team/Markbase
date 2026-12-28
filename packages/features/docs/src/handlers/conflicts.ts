import { answerFailure, logFailure } from "@markbase/shared/failure";
import { accountOf, type ConflictChoice, type DocConflict, type DocConflicts, type DocOutOfDate } from "@markbase/shared/docs";
import { atLeast, conflictsOf, openConflict, replacementOf, settleConflict, writeStart, type ConflictOf } from "../server";
import { requireDocCapability } from "./actor";
import { endpoint, type AllowedOnDoc } from "./define";
import { docLink } from "./doc-link";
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

/** What another document says against this one, where the caller can open that one too. A document that replaced all of another has nothing wrong in it, so its page is told nothing. */
export async function conflictsShownTo(req: Request, auth: AllowedOnDoc): Promise<DocConflicts> {
  const all = await conflictsOf(auth.doc.id);
  const see = async (some: ConflictOf[]) => (await Promise.all(some.map((c) => shown(req, c, auth)))).filter((c) => c !== null);
  const [conflicts, [whole]] = await Promise.all([see(all.filter((c) => c.mine.quote && c.other.quote)), see(all.filter((c) => !c.mine.quote))]);
  return { conflicts, out_of_date: whole ? outOfDate(whole) : null };
}

const outOfDate = ({ id, reason, other, choices }: DocConflict): DocOutOfDate => ({ id, reason, other: { id: other.id, title: other.title }, may_keep: choices.includes("both") });

/** The document that replaced all of this one, for an agent that reads it. Null when none did, or the caller cannot open that one. */
export async function replacementFor(req: Request, auth: AllowedOnDoc) {
  const whole = await replacementOf(auth.doc.id);
  if (!whole) return null;
  const there = await requireDocCapability(req, whole.other.docId, "viewer");
  if (!there.ok) return null;
  return {
    note: "All of this document is out of date. Read the one that replaced it, and rely on that.",
    reason: whole.reason,
    replaced_by: { id: there.doc.id, title: there.doc.title, url: docLink(req, accountOf(auth.actor), there.doc, there.team) },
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
}, async (req, _params, auth) => {
  try {
    return json((await conflictsShownTo(req, auth)) satisfies DocConflicts);
  } catch (e) {
    return answerFailure("docs_conflicts", e);
  }
});

const CHOICES: readonly string[] = ["this", "other", "both"] satisfies ConflictChoice[];
const isChoice = (v: string | undefined): v is ConflictChoice => v !== undefined && CHOICES.includes(v);

// POST { id, keep } — say which side stands. The other document's text follows.
// The change card presses the same buttons through a tool only it can see
// (@markbase/shared/docs/apps/changes-app); a tool's `id` is the document, so
// it names the conflict as `conflict`.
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
  let body: { id?: string; conflict?: string; keep?: string } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const which = body.conflict ?? body.id;
  if (typeof which !== "string" || !isChoice(body.keep)) return json({ error: "Say which conflict, and what to keep: this, other or both." }, 400);
  if (!("userId" in auth.actor)) return json({ error: "Sign in to choose." }, 403);
  const moved = json({ error: "The text changed while you looked." }, 409);
  try {
    const conflict = await openConflict(id, which);
    const seen = conflict && (await shown(req, conflict, auth));
    if (!conflict || !seen) return moved;
    if (!seen.choices.includes(body.keep)) return json({ error: "You can't make that change here. Open the other document instead." }, 403);
    if (!(await settleConflict(conflict, body.keep, auth.actor))) return moved;
    // The page that says what needs a person names it no more. The choice stands without it.
    await writeStart(conflict.vaultId).catch((e) => logFailure("writing Start here after a choice", e));
    return json({ ok: true });
  } catch (e) {
    return answerFailure("docs_settleConflict", e);
  }
});
