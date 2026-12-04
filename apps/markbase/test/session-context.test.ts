import { afterEach, describe, expect, it, vi } from "vitest";
import type { Json } from "@markbase/shared/json";
import {
  contextAgentOf,
  fetchOverview,
  runSessionContext,
  sessionContextOutput,
  type SessionContextDeps,
} from "../src/session-context";

// `markbase session-context`, run by an agent's session-start hook. What
// matters: each agent gets the line in the shape it reads, the read is marked
// as context (so it is not counted as the agent at work), and nothing it meets
// (signed out, offline, too slow, an odd answer) slows or breaks the session.

const START: Json = {
  vaults: [{ id: "v1", name: "First Vault" }],
  documents: [{ id: "d1", title: "PRD: Dark mode", excerpt: "", vault_id: "v1", updated_at: "2026-12-02" }],
  suggestions: [],
};

function deps(over: Partial<SessionContextDeps> = {}) {
  const asked: { url: string; headers: { [name: string]: string } }[] = [];
  const written: string[] = [];
  const d: SessionContextDeps = {
    config: () => ({ appUrl: "https://markbase.test", apiKey: "jsk_test" }),
    fetch: async (url, init) => {
      asked.push({ url, headers: init.headers });
      return { ok: true, json: async () => START };
    },
    write: (text) => written.push(text),
    waitMs: 50,
    ...over,
  };
  return { d, asked, written };
}

describe("contextAgentOf", () => {
  it("reads --agent, and takes Claude Code for anything it does not know", () => {
    expect(contextAgentOf(["--agent", "codex"])).toBe("codex");
    expect(contextAgentOf(["--agent", "cursor"])).toBe("cursor");
    expect(contextAgentOf(["--agent", "claude"])).toBe("claude");
    expect(contextAgentOf(["--agent", "other"])).toBe("claude");
    expect(contextAgentOf([])).toBe("claude");
  });
});

describe("sessionContextOutput", () => {
  it("gives Claude Code and Codex hookSpecificOutput, Cursor additional_context", () => {
    const claude = { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "L" } };
    expect(JSON.parse(sessionContextOutput("claude", "L"))).toEqual(claude);
    expect(JSON.parse(sessionContextOutput("codex", "L"))).toEqual(claude);
    expect(JSON.parse(sessionContextOutput("cursor", "L"))).toEqual({ additional_context: "L" });
  });

  it("is {} when there is nothing to say", () => {
    expect(sessionContextOutput("claude", null)).toBe("{}");
    expect(sessionContextOutput("cursor", null)).toBe("{}");
  });
});

describe("fetchOverview", () => {
  it("reads /docs/start with the saved key, marked as context, and makes the line", async () => {
    const { d, asked } = deps();
    expect(await fetchOverview(d)).toContain('First Vault ("PRD: Dark mode")');
    expect(asked).toEqual([
      { url: "https://markbase.test/api/v1/docs/start", headers: { Authorization: "Bearer jsk_test", "x-agent-context": "1" } },
    ]);
  });

  it("asks nothing when signed out", async () => {
    const { d, asked } = deps({ config: () => ({ appUrl: "https://markbase.test", apiKey: "" }) });
    expect(await fetchOverview(d)).toBeNull();
    expect(asked).toHaveLength(0);
  });

  it("is null when refused, offline, too slow or answered with something else", async () => {
    const answers: SessionContextDeps["fetch"][] = [
      async () => ({ ok: false, json: async () => ({ error: "Unauthorized" }) }),
      async () => {
        throw new Error("offline");
      },
      (_url, init) =>
        new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("timed out")))),
      async () => ({ ok: true, json: async () => ({ hello: "world" }) }),
    ];
    for (const fetch of answers) expect(await fetchOverview(deps({ fetch }).d)).toBeNull();
  });

  it("is null when the config cannot be read", async () => {
    const { d } = deps({
      config: () => {
        throw new Error("bad config");
      },
    });
    expect(await fetchOverview(d)).toBeNull();
  });
});

describe("runSessionContext", () => {
  it("answers --check with its name and asks nothing, so an installer knows it has the command", async () => {
    const { d, written, asked } = deps();
    await runSessionContext(["--check"], d);
    expect(written.join("")).toBe("session-context\n");
    expect(asked).toHaveLength(0);
  });

  it("prints the line for the agent the hook named", async () => {
    const { d, written } = deps();
    await runSessionContext(["--agent", "cursor"], d);
    expect(JSON.parse(written.join(""))).toEqual({ additional_context: expect.stringContaining("First Vault") });
  });

  it("prints {} when it has nothing, so the hook still answers in JSON", async () => {
    const { d, written } = deps({ config: () => ({ appUrl: "https://markbase.test", apiKey: "" }) });
    await runSessionContext(["--agent", "codex"], d);
    expect(written.join("")).toBe("{}\n");
  });
});

describe("runSessionContext with its own defaults", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reads the key from the environment, asks the instance and prints to stdout", async () => {
    vi.stubEnv("MARKBASE_API_KEY", "jsk_env");
    vi.stubEnv("MARKBASE_APP_URL", "https://markbase.test");
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      asked.push(`${url} ${new Headers(init.headers).get("authorization")}`);
      return Response.json(START);
    });
    const out: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((text: string | Uint8Array) => {
      out.push(String(text));
      return true;
    });
    await runSessionContext(["--agent", "claude"]);
    expect(asked).toEqual(["https://markbase.test/api/v1/docs/start Bearer jsk_env"]);
    expect(JSON.parse(out.join("")).hookSpecificOutput.additionalContext).toContain("First Vault");
  });
});
