// @vitest-environment jsdom
import "./ui/setup";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { checkpoint, createDoc, LIVE_FOR_MS, setMarkdown, type Move } from "@markbase/shared/docs";
import { LivePanel } from "../src/ui/live-panel";

const doc = createDoc("| A | B |\n| --- | --- |\n| A1🟩 | B1🟥 |\n\nx0\n");
vi.mock("../src/ui/ports", () => ({ useDocsPorts: () => null }));
vi.mock("../src/ui/doc-crdt-pool", () => ({ docCrdtPool: () => ({ join: async () => ({ doc }), release: () => undefined }) }));
const { useLiveWriters } = await import("../src/ui/use-live-writers");

const panel = (move: Partial<Move>) =>
  render(<LivePanel live={{ writers: [], teams: [], latest: [{ index: 1, at: 0, writer: "🟦 Tide 03", was: "", now: "", ...move }], now: 0 }} />);

describe("the Live tab", () => {
  it("shows what a square was and is, but of a longer text only the new one", () => {
    panel({ was: "A1🟥", now: "A1🟦" });
    expect(screen.getByRole("listitem").textContent).toContain("A1🟥 → A1🟦");
    document.body.innerHTML = "";
    panel({ was: "Hold the left flank at any cost", now: "Everyone to the right" });
    const row = screen.getByRole("listitem").textContent;
    expect(row).toContain("Everyone to the right");
    expect(row).not.toContain("left flank");
  });

  it("keeps a team in the score after everyone goes quiet and others moved last", async () => {
    const old = Date.now() - LIVE_FOR_MS * 2;
    checkpoint(doc, { author: "Host", at: old });
    const say = (writer: string, i: number) => {
      setMarkdown(doc, `| A | B |\n| --- | --- |\n| A1🟩 | B1🟥 |\n\nx${i}\n`);
      checkpoint(doc, { agents: [writer], at: old + i });
    };
    say("🟩 Moss 01", 1);
    for (let i = 2; i < 45; i++) say("🟥 Blaze 01", i);
    const { result, unmount } = renderHook(() => useLiveWriters("d", true));
    await waitFor(() => expect(result.current).not.toBeNull());
    const held = () => result.current!.teams.map((t) => [t.sign, t.held, t.live]).sort();
    expect(held()).toEqual([["🟥", 1, 0], ["🟩", 1, 0]].sort());
    await act(() => new Promise((r) => setTimeout(r, 1_400))); // worked out again
    expect(held()).toEqual([["🟥", 1, 0], ["🟩", 1, 0]].sort());
    unmount();
  });
});
