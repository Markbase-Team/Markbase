import { answerFailure, logFailure } from "@markbase/shared/failure";
import { accountOf, changeLines, getMarkdown, ownHistory, versionActor, withConflicts, type ChangeLine, type ChangesAnswer, type DocConflict } from "@markbase/shared/docs";
import type { Json } from "@markbase/shared/endpoint-tools";
import { personOf, readDocCrdt, versionCredit } from "../server";
import { requireDocCapability } from "./actor";
import { conflictsShownTo } from "./conflicts";
import { endpoint, type AllowedOnDoc } from "./define";
import { docLink } from "./doc-link";
import { json } from "./respond";

/** The most documents one card shows. */
const MOST_DOCUMENTS = 20;

/** The documents asked for: a JSON array in the query, or one id as it is. Null when it is neither. */
function idsFrom(value: string | null): string[] | null {
  if (!value) return null;
  let read: Json = value;
  try {
    read = JSON.parse(value);
  } catch {
    // One id, not in an array.
  }
  const ids = (Array.isArray(read) ? read : [read]).filter((v): v is string => typeof v === "string" && v !== "");
  return ids.length > 0 ? [...new Set(ids)] : null;
}

/** The conflicts to mark. The changes are what was asked for, so they are shown without them when these cannot be read. */
async function knownConflicts(req: Request, auth: AllowedOnDoc): Promise<DocConflict[]> {
  try {
    return (await conflictsShownTo(req, auth)).conflicts;
  } catch (e) {
    logFailure("docs_showChanges conflicts", e);
    return [];
  }
}

async function changesIn(req: Request, auth: AllowedOnDoc): Promise<ChangesAnswer["documents"][number]> {
  const { doc, actor } = auth;
  const viewer = await personOf(actor);
  const agent = actor.kind === "agent" ? versionActor(versionCredit(actor)).name : null;
  const { markdown, ...found } = await readDocCrdt(doc.id, doc.content, (y) => ({ ...changeLines(y, viewer, agent, ownHistory(y)), markdown: getMarkdown(y) }));
  const stands = (l: ChangeLine): boolean => l.removed === null;
  const conflicts = found.lines.some(stands) ? await knownConflicts(req, auth) : [];
  return { id: doc.id, title: doc.title, url: docLink(req, accountOf(actor), doc, auth.team), ...found, lines: withConflicts(found.lines, conflicts, markdown) };
}

// GET — what the asking agent changed in some documents that nobody has
// accepted yet, a line each. In an app that shows cards the answer is drawn as
// the change card (@markbase/shared/docs/apps/changes-app), where the person
// accepts and rejects. It is asked once, at the end: a card for every edit
// would bury the conversation.
export const showChangesEndpoint = endpoint({
  id: "docs_showChanges",
  method: "GET",
  path: "/docs/changes",
  capability: null,
  scope: "read",
  params: [{ name: "ids", type: "json", required: true, description: "Every document you changed, as an array of ids." }],
  summary: "Show the person what you changed, to accept or reject",
  skill: {
    whenToUse:
      "Once per request, as your last call: after your last edit, and after reading the document again if you check your work, not beside that read. With every document you edited; not after each edit, and not for a document you only created. An app that shows cards draws the changes with Accept and Reject, with the whole document one press away, so do not list them again in your reply.",
    input: "ids: [\"…\", \"…\"]",
    output: "{ documents: [{ id, title, url, base, lines: [{ id, kind, parts: [{ value, added?, removed? }], removed, by, conflicts }], others }], not_shown: [id] }",
    example: `curl -s -G -H "$AUTH" -H "$CLIENT" --data-urlencode 'ids=["'"$ID"'"]' "$BASE/docs/changes"`,
  },
}, async (req) => {
  const ids = idsFrom(new URL(req.url).searchParams.get("ids"));
  if (!ids) return json({ error: "Say which documents: ids, an array." }, 400);
  if (ids.length > MOST_DOCUMENTS) return json({ error: `At most ${MOST_DOCUMENTS} documents at once.` }, 400);
  try {
    // Accepting and rejecting take edit access, and so does seeing what waits for it (docs_readDoc).
    const asked = await Promise.all(ids.map(async (id) => ({ id, auth: await requireDocCapability(req, id, "editor") })));
    const mine = asked.flatMap(({ auth }) => (auth.ok ? [auth] : []));
    if (mine.length === 0) return json({ error: "None of these documents is there for you to edit." }, 404);
    return json({
      documents: await Promise.all(mine.map((auth) => changesIn(req, auth))),
      not_shown: asked.flatMap(({ id, auth }) => (auth.ok ? [] : [id])),
    } satisfies ChangesAnswer);
  } catch (e) {
    return answerFailure("docs_showChanges", e);
  }
});
