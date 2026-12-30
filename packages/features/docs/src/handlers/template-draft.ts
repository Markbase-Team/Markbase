import { answerFailure } from "@markbase/shared/failure";
import { DRAFT_WORDS, draftTemplate, hasDream } from "../server";
import { endpoint } from "./define";
import { noDream } from "./dream-runs";
import { json } from "./respond";
import { vaultIn } from "./vaults";

// POST { name, words } — a template the dream can fill in, from what a person says it is for. Nothing is saved.
export const draftTemplateEndpoint = endpoint({
  id: "docs_draftTemplate",
  method: "POST",
  path: "/vaults/:id/template-drafts",
  capability: null,
  connectionAccess: "editor",
  scope: "write",
  params: [
    { name: "name", type: "string", required: true, description: "What the file is called." },
    { name: "words", type: "string", required: true, description: `What it should keep, in plain words, at most ${DRAFT_WORDS} characters.` },
  ],
  summary: "Draft a template for a vault's dream from a description",
  humanOnly: true,
  why: "It asks a model on the instance's account. An agent writes a template itself, as an ordinary file.",
}, async (req, { id }, a) => {
  const at = await vaultIn(id, a.actor.userId);
  if ("error" in at) return at.error;
  const body: { name?: string; words?: string } | null = await req.json().catch(() => null);
  const { name, words } = body ?? {};
  if (typeof name !== "string" || !name.trim() || typeof words !== "string" || !words.trim()) return json({ error: "Say what the file is called and what it should keep." }, 400);
  if (words.length > DRAFT_WORDS || name.length > 200) return json({ error: `Say it in ${DRAFT_WORDS} characters or fewer.` }, 400);
  try {
    if (!(await hasDream(id))) return noDream();
    const draft = await draftTemplate(a.actor.userId, name.trim(), words.trim());
    if ("content" in draft) return json({ content: draft.content });
    return draft.refused === "too_many_today"
      ? json({ error: "You used today's drafts. Try again tomorrow, or leave the description empty and write the template yourself.", code: draft.refused }, 429)
      : json({ error: "Couldn't write the template just now. Try again, or leave the description empty and write it yourself.", code: draft.refused }, 502);
  } catch (e) {
    return answerFailure("docs_draftTemplate", e);
  }
});
