import type { ModelInfo, Options } from "@anthropic-ai/claude-agent-sdk";
import { modelsWith, inTime, type AgentModels } from "../../core/models";
import { getEnhancedPath } from "../../utils/env";
import { loadClaudeAgentQuery } from "./loadClaudeAgentSdk";
import { MessageQueue } from "./runtime/messageQueue";
import type { SessionInput } from "./runtime/claudeSession";

/** The list, with the model in the person's Claude settings as the standard one. */
export function claudeModelsOf(rows: ModelInfo[], setting: string | undefined): AgentModels {
  const models = rows.map((m) => ({ id: m.value, name: m.displayName.replace(/ \(recommended\)$/, ""), about: m.description }));
  const standard = rows.find((m) => m.value === setting || m.resolvedModel === setting)?.value ?? setting ?? "default";
  return modelsWith(models, standard);
}

/** The models the account signed in here can use. Nothing is asked of a model, and no conversation is kept. */
export async function readClaudeModels(cwd: string, pathToClaudeCodeExecutable?: string): Promise<AgentModels> {
  const query = await loadClaudeAgentQuery();
  const { resolveSettings } = await import("@anthropic-ai/claude-agent-sdk");
  const input = new MessageQueue<SessionInput>();
  const options: Options = {
    cwd,
    env: { ...process.env, PATH: getEnhancedPath() } as Record<string, string>,
    // Their settings can say which models there are. Their hooks and tool servers have no part in it.
    settingSources: ["user"],
    settings: { disableAllHooks: true },
    strictMcpConfig: true,
    persistSession: false,
    ...(pathToClaudeCodeExecutable && { pathToClaudeCodeExecutable }),
  };
  const stream = query({ prompt: input, options });
  try {
    const [rows, settings] = await inTime(
      Promise.all([stream.supportedModels(), resolveSettings({ cwd, settingSources: ["user"] }).catch(() => null)])
    );
    return claudeModelsOf(rows, settings?.effective.model);
  } finally {
    input.end();
    void Promise.resolve(stream.return(undefined)).catch(() => {});
  }
}
