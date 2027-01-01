import { toolsFrom, type AgentTool } from "../endpoint-tools";
import { FLAG_NAMES, type FlagName } from "../flags";
import { AGENT_ENDPOINTS, FLAGGED_ENDPOINTS } from "./endpoints";

// The tools this server offers agents: every endpoint in the registry that is
// not hidden from them. What a tool is, and how one is read back from a
// server's answer, is shared by every feature (@markbase/shared/endpoint-tools).

export {
  AGENT_TOOLS_PATH,
  parseAgentTools,
  pathParams,
  toolInputSchema,
  type AgentTool,
  type ToolInputSchema,
  type ToolProperty,
} from "../endpoint-tools";

/** Every tool, from the endpoint registry as this build has it, with those behind the flags that are on. */
export function agentTools(flags: readonly FlagName[] = []): AgentTool[] {
  return toolsFrom([...AGENT_ENDPOINTS, ...FLAGGED_ENDPOINTS.filter((e) => e.flag && flags.includes(e.flag))]);
}

/** Every tool there is, whoever asks: to find one that is called. Its own code says who may. */
export const everyAgentTool = (): AgentTool[] => agentTools(FLAG_NAMES);
