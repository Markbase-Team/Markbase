import { computersOf } from "@markbase/server/api-keys";
import { LOCAL_AGENT_IDS, type DreamQuestion, type DreamReply, type DreamWork, type DreamWorkAsk, type LocalAgent, type LocalAgentId } from "@markbase/shared/agents";
import type { DreamRunners } from "@markbase/shared/docs";
import { logFailure } from "@markbase/shared/failure";
import { checkDream, dreamProject, dreamsRunningOn } from "./dream";
import { zeroth, ZerothError, type ZerothRequest } from "./zeroth";

// A dream that runs on an agent on its owner's computer. Zeroth's questions
// wait for it; the computer takes them through here, puts them to the agent
// the owner picked, and sends the answers back. Only the owner's computers are
// handed anything, and only questions of the owner's own vaults.

/** What this account's dreams can run on now. */
export async function dreamRunners(ownerId: string): Promise<DreamRunners> {
  const computers = await computersOf(ownerId);
  const problemOf = (agent: LocalAgentId): Pick<LocalAgent, "problem" | "signIn"> => {
    const found = computers.flatMap((agents) => agents.filter((a) => a.agent === agent));
    if (!computers.length) return { problem: "Open Markbase on your computer" };
    if (!found.length) return { problem: "Not on your computer" };
    // One computer where it works is enough, then one where it only has to be signed in.
    const best = found.find((a) => a.problem === null) ?? found.find((a) => a.signIn) ?? found[0]!;
    return { problem: best.problem, ...(best.signIn && { signIn: true }) };
  };
  return {
    server: !process.env.ZEROTH_LOCAL_AGENTS_ONLY,
    computer: computers.length > 0,
    agents: LOCAL_AGENT_IDS.map((agent) => ({ agent, ...problemOf(agent) })),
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
  for (const dream of await dreamsRunningOn(usable, ownerId)) {
    // One vault's trouble does not keep the others waiting.
    try {
      const held = holding.filter((h) => h.vault === dream.vaultId).map((h) => h.id);
      const got = await zeroth.requests(dream.project, held, Math.max(0, take - work.questions.length));
      for (const request of got.requests) work.questions.push(questionOf(request, dream.vaultId, dream.agent));
      // The run has ended: save it now, with no window open to ask.
      if (got.active || (await checkDream(dream.vaultId)).state === "running") work.active = true;
    } catch (e) {
      logFailure("dream work", e);
    }
  }
  return work;
}

/** Send an answer on. What is wrong when it cannot be used (422) or nothing waits for it (404). */
export async function answerDreamWork(vaultId: string, id: string, reply: DreamReply): Promise<{ status: 404 | 422; error: string } | null> {
  const project = await dreamProject(vaultId);
  if (!project) return { status: 404, error: "Nothing waits for this answer." };
  try {
    await zeroth.answer(project, id, reply);
    return null;
  } catch (e) {
    if (!(e instanceof ZerothError) || ![400, 404, 422].includes(e.status)) throw e;
    // 400: the answer holds something that cannot be kept, which another answer may not.
    return { status: e.status === 404 ? 404 : 422, error: e.message.replace(/^Zeroth: /, "") };
  }
}
