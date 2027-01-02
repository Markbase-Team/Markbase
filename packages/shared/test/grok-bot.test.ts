import { expect, it } from "vitest";
import { agentOfKey } from "../src/connect-links";
import { grokBotSetup, grokBotSetupLink, isGrokBotHook, maybeGrokBot } from "../src/grok-bot";

it("knows a Grok Bot webhook by its servers, and sends a key nowhere else", () => {
  for (const url of ["https://api2.cursor.sh/automations/webhook/1", "https://hooks.grok.com/x", "https://api.x.ai/hook"]) expect(isGrokBotHook(url)).toBe(true);
  for (const url of ["http://api2.cursor.sh/a", "https://cursor.sh.evil.com/a", "https://evilcursor.sh/a", "https://u:p@api2.cursor.sh/a", "https://api2.cursor.sh:8443/a", "https://127.0.0.1/a", "not a url", ""]) expect(isGrokBotHook(url)).toBe(false);
});

it("writes the whole setup in one message, short enough for a link to fill in", () => {
  const message = grokBotSetup("https://a-long-name.for-an-instance.example.com/mcp");
  expect(message.length).toBeLessThanOrEqual(1000);
  expect(message).not.toContain("\n");
  const link = new URL(grokBotSetupLink("https://markbase.so/mcp"));
  expect(link.href.startsWith("grokbot://app/v1/prompt?")).toBe(true);
  expect(link.searchParams.get("text")).toBe(grokBotSetup("https://markbase.so/mcp"));
});

it("takes a sign-in by Grok or Cursor for Grok Bot's, until it says that it is something else", () => {
  expect(maybeGrokBot({ name: "Cursor · 2027-01-02", provider: "unknown" })).toBe(true);
  expect(maybeGrokBot({ name: "Grok Bot · 2027-01-02", provider: "unknown" })).toBe(true);
  expect(maybeGrokBot({ name: "Cursor · 2027-01-02", provider: "cursor" })).toBe(false);
  expect(maybeGrokBot({ name: "Cursor · 2027-01-02", provider: "grok" })).toBe(true);
  expect(agentOfKey({ name: "Cursor · 2027-01-02", provider: "grok" })).toBeNull();
  expect(maybeGrokBot({ name: "Claude · 2027-01-02", provider: "unknown" })).toBe(false);
});
