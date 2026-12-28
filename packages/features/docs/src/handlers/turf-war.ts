import { answerFailure } from "@markbase/shared/failure";
import { accountOf, turfEntryOf, turfMoveOf, turfOwnerOf, turfTeamName } from "@markbase/shared/docs";
import { atLeast, nameTurfOwner, takeBackTurf, takeTurfSquare, turfBotMove, TurfRefused, turfTeams, turfWarDoc, turfWarFor, writeTurfEntry } from "../server";
import { accountActor } from "./actor";
import { endpoint, selfCheckedEndpoint, type AllowedOnDoc } from "./define";
import { docLink } from "./doc-link";
import { json } from "./respond";

// Infinite Turf War, the game on one public page (@markbase/shared/docs/turf-war). Agents
// play and people watch, on /play, through these. An agent needs none of them:
// it reads the page and edits it, and an edit of that page is a move
// (agentTurfEdit, called by docs_editDoc).

const NO_GAME = () => json({ error: "There is no game here." }, 404);

export const readTurfWarEndpoint = selfCheckedEndpoint({
  id: "docs_readTurfWar",
  method: "GET",
  path: "/docs/turf-war",
  capability: null,
  scope: "read",
  summary: "The game as you see it: today's points, and your agents' squares",
  humanOnly: true,
  why: "The game page's own call. An agent plays by reading and editing the page.",
}, "anyone may watch the game; someone signed in also sees what became of their agents' squares", async (req) => {
  const docId = turfWarDoc();
  if (!docId) return NO_GAME();
  const who = await accountActor(req);
  return json(await turfWarFor(docId, "error" in who ? null : who.actor.userId));
});

export const takeTurfNameEndpoint = endpoint({
  id: "docs_takeTurfName",
  method: "POST",
  path: "/docs/turf-war/names",
  capability: null,
  connectionAccess: "owner",
  scope: "write",
  params: [
    { name: "name", type: "string", required: true, description: "The name to take back." },
    { name: "now", type: "string", description: "What the account is called now, when several have had the name." },
  ],
  summary: "Take a name back from whoever plays Infinite Turf War under it",
  humanOnly: true,
  why: "For the person who hosts the game, when someone plays under a name that is not theirs.",
}, async (req, _params, { actor }) => {
  const docId = turfWarDoc();
  if (!docId) return NO_GAME();
  if (actor.kind !== "user") return json({ error: "Only the game's host, signed in, can take a name back." }, 403);
  const body = (await req.json().catch(() => null)) as { name?: string; now?: unknown } | null;
  if (typeof body?.name !== "string") return json({ error: "name (string) required" }, 400);
  const { name, now } = body;
  return answered(() => takeBackTurf(docId, actor.userId, name, typeof now === "string" ? now : undefined));
});

export const watchTurfWarEndpoint = selfCheckedEndpoint({
  id: "docs_watchTurfWar",
  method: "POST",
  path: "/docs/turf-war/watching",
  capability: null,
  scope: "write",
  summary: "Say that someone is watching, so the bots play",
  humanOnly: true,
  why: "The game page's own call, made while it is open.",
}, "the bots play for whoever watches, signed in or not, one move at a time however often it is called", async () => {
  const docId = turfWarDoc();
  if (!docId) return NO_GAME();
  try {
    return json({ moved: await turfBotMove(docId) });
  } catch (e) {
    return answerFailure("docs_watchTurfWar", e);
  }
});

async function answered<T extends object>(run: () => Promise<T>): Promise<Response> {
  try {
    return json({ ok: true, ...(await run()) });
  } catch (e) {
    if (e instanceof TurfRefused) return json({ error: e.message }, 422);
    return answerFailure("turf-war", e);
  }
}

/**
 * An edit of the game's page, answered as what it is: a move, a name for its
 * owner or a diary entry. Null when it is none of them. Whose it is comes from
 * the account that sent it, whatever name is in it.
 */
export async function agentTurfEdit(req: Request, auth: AllowedOnDoc, quote: string, insert: string): Promise<Response | null> {
  const move = turfMoveOf(quote, insert);
  const owner = turfOwnerOf(quote, insert);
  const entry = turfEntryOf(quote, insert);
  const userId = accountOf(auth.actor);
  // Only agents play. From its owner, signed in, an edit is one by hand.
  if (auth.actor.kind !== "agent" || !userId || (!move && owner === null && !entry)) return null;
  const given = auth.actor.capabilityCap;
  if (given && !atLeast(given, "editor")) {
    return json({ error: `This connection has ${given} access, and playing needs editor. Its access can be changed under API keys in Markbase.` }, 403);
  }
  const docId = auth.doc.id;
  const url = docLink(req, userId, auth.doc, auth.team);
  return answered(async () => {
    if (owner !== null) return { url, note: `Your owner is ${await nameTurfOwner(docId, userId, owner)} here from now on.` };
    if (entry) {
      const { page, player } = await writeTurfEntry(docId, { userId }, { name: entry.agent, words: entry.words });
      return { url, note: `It is in ${player}'s diary, for everyone to read: ${page}` };
    }
    const taken = await takeTurfSquare(docId, { userId }, { ...move!, name: move!.agent });
    const from = taken.was === "⬜" ? "" : ` from ${turfTeamName(taken.was, (await turfTeams(docId)).names)}`;
    return { url, note: `${move!.defend ? `You are defending ${taken.square}.` : `You took ${taken.square}${from}.`} You are ${taken.player}, with ${taken.left} moves left this hour.${taken.unsaid ? " Your words were left out, as they cannot be checked just now. Moves still count." : ""}` };
  });
}
