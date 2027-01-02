import { describe, expect, it } from "vitest";
import type { ModelInfo } from "@anthropic-ai/claude-agent-sdk";
import { claudeModelsOf } from "../src/providers/claude/claudeModels";

const rows = [
  { value: "default", resolvedModel: "claude-opus-5-6", displayName: "Default (recommended)", description: "Use the default model" },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-6", displayName: "Sonnet", description: "For simpler tasks" },
] as ModelInfo[];

describe("Claude's models", () => {
  it("are the ones it lists, and the person's own setting is the standard one", () => {
    expect(claudeModelsOf(rows, undefined)).toEqual({
      models: [{ id: "default", name: "Default", about: "Use the default model" }, { id: "sonnet", name: "Sonnet", about: "For simpler tasks" }],
      standard: "default",
    });
    expect(claudeModelsOf(rows, "claude-sonnet-5-6").standard).toBe("sonnet");
    const own = claudeModelsOf(rows, "my-gateway-model");
    expect(own.standard).toBe("my-gateway-model");
    expect(own.models[0]).toEqual({ id: "my-gateway-model", name: "my-gateway-model" });
  });
});
