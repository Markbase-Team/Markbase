import { answerFailure } from "@markbase/shared/failure";
import { acceptRevisions, getMarkdown, noteRejected, rejectRevisions, RevisionError, setTracking, textFingerprint } from "@markbase/shared/docs";
import { asNoNews, editDocCrdt, isByDream, personOf, readDocCrdt, revisionsAnswer } from "../server";
import { endpoint, type Endpoint } from "./define";
import { json } from "./respond";

// Track changes, Word style (shared/src/docs/revisions.ts). An edit takes
// effect at once and stays a revision until someone with edit access accepts
// or rejects it, a person or an agent alike. docs_readDoc lists them.

/** The text moved on since the revisions were read: their ids may name other blocks now. */
class StaleBase extends Error {}

type Body = { ids?: string[]; all?: boolean; base?: string };

function isIds(v: string[] | undefined): v is string[] {
  return Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string");
}

/** Accept and reject are one shape: which revisions, and the text their ids were read from. */
function reviewEndpoint(way: "accept" | "reject"): Endpoint {
  const accept = way === "accept";
  return endpoint({
    id: accept ? "docs_acceptRevisions" : "docs_rejectRevisions",
    method: "POST",
    path: `/docs/:id/revisions/${way}`,
    capability: "editor",
    scope: "write",
    params: [
      { name: "ids", type: "json", required: false, description: "The revisions, as an array of the ids docs_readDoc gives (\"u3\", \"r5\"). Or all." },
      { name: "all", type: "boolean", required: false, description: "Every revision." },
      { name: "base", type: "string", required: true, description: "The base docs_readDoc gave with the revisions: which text their ids were read from." },
    ],
    summary: accept ? "Accept revisions: keep the text, drop the mark" : "Reject revisions: put the accepted text back",
    skill: {
      whenToUse: accept
        ? "When a revision is right as it is. The text does not change; it stops being marked. Read the document first: ids and base come with its revisions."
        : "When a revision should not stand. Its block goes back to the accepted text, as an edit credited to you. Read the document first: ids and base come with its revisions.",
      input: "{ ids: [\"u3\", \"r5\"] | all: true, base }",
      output: "{ revisions, tracking, base }  ·  409 with the revisions now when the text changed since base",
      example: `curl -s -X POST -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' \\
  -d '{"ids":["u3"],"base":"'"$BASE_MARK"'"}' "$BASE/docs/$ID/revisions/${way}"`,
    },
  }, async (req, { id }, auth) => {
    let body: Body = {};
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    const which = body.all === true ? "all" : isIds(body.ids) ? body.ids : null;
    if (!which || typeof body.base !== "string") return json({ error: "Say ids or all, and the base the revisions came with." }, 400);
    const base = body.base;
    const viewer = await personOf(auth.actor);
    try {
      const settle = async () => (await editDocCrdt(id, auth.doc.content, { actor: auth.actor }, (doc) => {
        const before = getMarkdown(doc);
        if (textFingerprint(before) !== base) throw new StaleBase();
        if (accept) acceptRevisions(doc, which, viewer);
        else rejectRevisions(doc, which, viewer);
        const after = getMarkdown(doc);
        // The next dream does not write it again.
        if (isByDream(auth.doc)) noteRejected(doc, before, after, new Date().toISOString());
        return { before, after, answer: revisionsAnswer(doc, viewer) };
      })).result;
      return json((isByDream(auth.doc) ? await asNoNews(auth.doc, settle) : await settle()).answer);
    } catch (e) {
      if (e instanceof StaleBase) {
        const now = await readDocCrdt(id, auth.doc.content, (doc) => revisionsAnswer(doc, viewer));
        return json({ error: "The text changed since these revisions were read. Here they are now.", ...now }, 409);
      }
      if (e instanceof RevisionError) return json({ error: e.message }, 422);
      return answerFailure(accept ? "docs_acceptRevisions" : "docs_rejectRevisions", e);
    }
  });
}

export const acceptRevisionsEndpoint = reviewEndpoint("accept");
export const rejectRevisionsEndpoint = reviewEndpoint("reject");

// PUT { on } — track changes on or off for the document. Off, edits are not
// revisions; the ones already there stay.
export const trackingEndpoint = endpoint({
  id: "docs_setTracking",
  method: "PUT",
  path: "/docs/:id/tracking",
  capability: "editor",
  scope: "write",
  params: [{ name: "on", type: "boolean", required: true, description: "Whether edits become revisions." }],
  summary: "Turn track changes on or off",
  skill: {
    whenToUse: "Only when the person asks. Tracking is on by default: every edit stays a revision until someone accepts or rejects it, except to the person who typed it.",
    input: "{ on: boolean }",
    output: "{ revisions, tracking, base }",
    example: `curl -s -X PUT -H "$AUTH" -H "$CLIENT" -H 'content-type: application/json' -d '{"on":false}' "$BASE/docs/$ID/tracking"`,
  },
}, async (req, { id }, auth) => {
  let body: { on?: boolean } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (typeof body.on !== "boolean") return json({ error: "on (boolean) required" }, 400);
  const on = body.on;
  const viewer = await personOf(auth.actor);
  try {
    const { result } = await editDocCrdt(id, auth.doc.content, { actor: auth.actor }, (doc) => {
      setTracking(doc, on);
      return revisionsAnswer(doc, viewer);
    });
    return json(result);
  } catch (e) {
    return answerFailure("docs_setTracking", e);
  }
});
