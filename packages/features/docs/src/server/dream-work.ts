import { computersOf } from "@markbase/server/api-keys";
import { supabase } from "@markbase/server/supabase";
import { LOCAL_AGENT_IDS, isLocalAgentId, type DreamQuestion, type DreamReply, type DreamWork, type DreamWorkAsk, type LocalAgent, type LocalAgentId } from "@markbase/shared/agents";
import type { DreamRunners } from "@markbase/shared/docs";
import { logFailure } from "@markbase/shared/failure";
import { checkDream } from "./dream";
import { zeroth, ZerothError, type ZerothRequest } from "./zeroth";

// A dream that runs on an agent on its owner's computer. Zeroth's questions
// wait for it; the computer takes them through here, puts them to the agent
// the owner picked, and sends the answers back. Only the owner's computers are
// handed anything, and only questions of the owner's own vaults.

const db = () => supabase.schema("docs");

/** What this account's dreams can run on now. */
export async function dreamRunners(ownerId: string): Promise<DreamRunners> {
  const computers = await computersOf(ownerId);
  const problemOf = (agent: LocalAgentId): string | null => {
    const found = computers.flatMap((agents) => agents.filter((a) => a.agent === agent));
    if (!computers.length) return "Open Markbase on your computer";
    if (!found.length) return "Not on your computer";
    // One computer where it works is enough.
    return found.some((a) => a.problem === null) ? null : found[0]!.problem;
  };
  return {
    server: !process.env.ZEROTH_LOCAL_AGENTS_ONLY,
    computer: computers.length > 0,
    agents: LOCAL_AGENT_IDS.map((agent) => ({ agent, problem: problemOf(agent) })),
  };
}

const questionOf = ({ id, task, system, context, prompt, schema }: ZerothRequest, vault: string, agent: LocalAgentId): DreamQuestion => ({
  id,
  vault,
  agent,
  system,
  prompt: context ? `${context}\n\n${prompt}` : prompt,
  schema,
  effort: task === "judge" ? "high" : "low",
});

/** Keep the questions a computer still has in hand, and give it up to `take` more, from the owner's dreams that run on an agent it has. */
export async function takeDreamWork(ownerId: string, agents: readonly LocalAgent[], holding: DreamWorkAsk["holding"], take: number): Promise<Omit<DreamWork, "available">> {
  const usable = agents.filter((a) => a.problem === null).map((a) => a.agent);
  const work: Omit<DreamWork, "available"> = { active: false, questions: [] };
  if (!usable.length) return work;
  const { data, error } = await db().from("dreams").select("vault_id, project_id, agent, vaults!inner(owner_id)").eq("vaults.owner_id", ownerId).in("agent", usable).not("run_id", "is", null).order("started_at");
  if (error) throw error;
  for (const dream of data as { vault_id: string; project_id: string; agent: string }[]) {
    if (!isLocalAgentId(dream.agent)) continue;
    // One vault's trouble does not keep the others waiting.
    try {
      const held = holding.filter((h) => h.vault === dream.vault_id).map((h) => h.id);
      const got = await zeroth.requests(dream.project_id, held, take - work.questions.length);
      for (const request of got.requests) work.questions.push(questionOf(request, dream.vault_id, dream.agent));
      // The run has ended: save it now, with no window open to ask.
      if (got.active || (await checkDream(dream.vault_id)).state === "running") work.active = true;
    } catch (e) {
      logFailure("dream work", e);
    }
  }
  return work;
}

/** Send an answer on. What is wrong when it cannot be used (422) or nothing waits for it (404). */
export async function answerDreamWork(vaultId: string, id: string, reply: DreamReply): Promise<{ status: 404 | 422; error: string } | null> {
  const { data, error } = await db().from("dreams").select("project_id").eq("vault_id", vaultId).maybeSingle();
  if (error) throw error;
  if (!data) return { status: 404, error: "Nothing waits for this answer." };
  try {
    await zeroth.answer((data as { project_id: string }).project_id, id, reply);
    return null;
  } catch (e) {
    if (!(e instanceof ZerothError) || ![400, 404, 422].includes(e.status)) throw e;
    // 400: the answer holds something that cannot be kept, which another answer may not.
    return { status: e.status === 404 ? 404 : 422, error: e.message.replace(/^Zeroth: /, "") };
  }
}
