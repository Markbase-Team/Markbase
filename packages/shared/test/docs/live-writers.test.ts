import { describe, expect, it } from "vitest";
import { archiveOldVersions, checkpoint, createDoc, LIVE_FOR_MS, liveView, movesAfter, setMarkdown, teamOf, teamsIn, teamsWithLines } from "../../src/docs";

const BOARD = "# War\n\n🟥 against 🟦\n\n| 1 | 2 |\n| --- | --- |\n| A1🟥 | A2🟦 |\n";

function game() {
  const doc = createDoc(BOARD);
  checkpoint(doc, { author: "Jessie", label: "Created", at: 0 });
  let text = BOARD;
  const play = (writer: string, was: string, now: string, at: number) => {
    text = text.replace(was, now);
    setMarkdown(doc, text);
    checkpoint(doc, { agents: [writer], at });
  };
  return { doc, play, text: () => text };
}

describe("movesAfter", () => {
  it("says who changed which square, and into what; making the page is no move", () => {
    const { doc, play } = game();
    play("🟦 Tide 1", "A1🟥", "A1🟦", 1_000);
    play("🟥 Blaze 1", "A2🟦", "A2🟥", 2_000);
    expect(movesAfter(doc, -1)).toEqual([
      { index: 1, at: 1_000, writer: "🟦 Tide 1", was: "A1🟥", now: "A1🟦" },
      { index: 2, at: 2_000, writer: "🟥 Blaze 1", was: "A2🟦", now: "A2🟥" },
    ]);
    expect(movesAfter(doc, 1).map((m) => m.index)).toEqual([2]);
    expect(movesAfter(doc, 2)).toEqual([]);
  });

  it("tells a line put in apart from one changed", () => {
    const { doc, play } = game();
    play("🟥 Blaze 1", "🟥 against 🟦\n", "🟥 against 🟦\nto the left!\n", 1_000);
    expect(movesAfter(doc, 0)).toMatchObject([{ was: "", now: "to the left!" }]);
  });

  it("keeps its place when the oldest versions are archived", () => {
    const { doc, play } = game();
    for (let i = 0; i < 120; i++) play("🟥 Blaze 1", i % 2 ? "A1🟦" : "A1🟥", i % 2 ? "A1🟥" : "A1🟦", i);
    const seen = movesAfter(doc, -1).at(-1)!.index;
    expect(archiveOldVersions(doc, { most: 100 }).length).toBeGreaterThan(0);
    play("🟦 Tide 1", "A2🟦", "A2🟥", 500);
    expect(movesAfter(doc, seen)).toMatchObject([{ index: 121, writer: "🟦 Tide 1", was: "A2🟦", now: "A2🟥" }]);
    expect(movesAfter(doc, -1)[0].index).toBeGreaterThan(1);
  });
});

describe("liveView", () => {
  it("counts a writer once, by team, until it has been quiet too long; squares only in tables", () => {
    const { doc, play, text } = game();
    play("🟦 Tide 1", "A1🟥", "A1🟦", 1_000);
    play("🟦 Tide 1", "A1🟦", "A1🟥", 5_000);
    play("🟥 Blaze 1", "A2🟦", "A2🟥", 2_000);
    const at = (now: number) => liveView(movesAfter(doc, -1), text(), now);
    expect(at(5_000).writers.map((w) => [w.short, w.moves, w.lastAt])).toEqual(expect.arrayContaining([["Tide 1", 2, 5_000], ["Blaze 1", 1, 2_000]]));
    expect(at(5_000).writers).toHaveLength(2);
    expect(at(5_000).teams).toEqual([
      { sign: "🟥", live: 1, held: 2 },
      { sign: "🟦", live: 1, held: 0 },
    ]);
    expect(at(2_000 + LIVE_FOR_MS + 1).writers.map((w) => w.short)).toEqual(["Tide 1"]);
  });

  it("still counts what a team holds when its moves are no longer remembered", () => {
    const { doc, play, text } = game();
    play("🟥 Blaze 1", "A2🟦", "A2🟥", 2_000);
    expect(liveView(movesAfter(doc, -1), text().replace("A1🟥", "A1🟦"), 9e9, ["🟦"]).teams).toEqual([
      { sign: "🟥", live: 0, held: 1 },
      { sign: "🟦", live: 0, held: 1 },
    ]);
  });

  it("knows a team by a line it wrote, when its versions are archived", () => {
    const { doc, play } = game();
    play("🟦 Tide 1", "🟥 against 🟦", "The sea always wins", 1);
    for (let i = 0; i < 120; i++) play("🟥 Blaze 1", i % 2 ? "A1🟦" : "A1🟥", i % 2 ? "A1🟥" : "A1🟦", 2 + i);
    archiveOldVersions(doc, { most: 100 });
    expect(teamsIn(movesAfter(doc, -1))).toEqual(["🟥"]);
    expect(teamsWithLines(doc).sort()).toEqual(["🟥", "🟦"].sort());
  });

  it("has teams only for names that start with an emoji", () => {
    expect([teamOf("🟥 Blaze 07"), teamOf("Jessie's Claude"), teamOf("7 dwarfs")]).toEqual(["🟥", null, null]);
  });
});
