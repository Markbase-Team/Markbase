// `markbase session-end --agent …`: the Stop hook that CLI 0.9.2 installed
// runs this when an agent's turn ends. It made the organize offer then; the
// offer now comes from `markbase write-audit`, at the write, since agent
// sessions rarely end (docs/agent-activation-plan.md, step 7). The command
// stays so those installed hooks keep working: it reads nothing, prints
// nothing (a stop hook's output can tell the agent to keep going) and exits 0.
export async function runSessionEnd(_argv: string[]): Promise<null> {
  return null;
}
