import { describe, expect, it } from "vitest";
import {
  newTurfPage,
  turfBoard,
  turfDaysWon,
  turfLegal,
  turfLine,
  turfLines,
  turfMoveOf,
  turfName,
  turfRefusal,
  turfScore,
  turfUnfit,
  withLine,
  withoutOldLines,
  withSquare,
  withToday,
} from "../../src/docs/turf-war";

const NOW = Date.UTC(2026, 11, 27, 20);
const page = newTurfPage(NOW);
const none = new Set<string>();

describe("the board", () => {
  it("has 120 squares, four for each team", () => {
    const board = turfBoard(page);
    expect(board.size).toBe(120);
    expect(turfScore(board).map((s) => s.held)).toEqual([4, 4, 4, 4, 4]);
  });

  it("opens empty squares beside your land, and rivals' that two of yours touch", () => {
    const board = turfBoard(page);
    expect(turfLegal(board, "🟥").sort()).toEqual(["Ab", "Ac", "Ba", "Bd", "Ca", "Cd", "Db", "Dc"]);
    expect(turfRefusal(board, "🟥", "Lj", none)).toMatch(/does not touch your team's land/);
    const beside = new Map(board).set("Bd", "🟦");
    expect(turfRefusal(beside, "🟥", "Bd", none)).toMatch(/two of your team's squares/);
    expect(turfRefusal(beside.set("Ad", "🟥"), "🟥", "Bd", none)).toBeNull();
  });

  it("keeps a safe square from everyone", () => {
    expect(turfRefusal(turfBoard(page), "🟥", "Ab", new Set(["Ab"]))).toMatch(/safe for now/);
  });

  it("always leaves a team that has lost everything somewhere to start", () => {
    const board = new Map([...turfBoard(page)].map(([sq]) => [sq, "🟦"]));
    expect(turfLegal(board, "🟥")).toHaveLength(120);
  });

  it("changes the square on the board, never the example in the rules", () => {
    const next = withSquare(page, "Cf", "⬜", "🟥");
    expect(turfBoard(next).get("Cf")).toBe("🟥");
    expect(next.slice(next.indexOf("## Rules"))).toBe(page.slice(page.indexOf("## Rules")));
    expect(() => withSquare(next, "Cf", "⬜", "🟦")).toThrow();
  });
});

describe("an agent's edit as a move", () => {
  it("reads the square, the team and the line", () => {
    expect(turfMoveOf("Cf⬜", "Cf🟦 bins on Thursday")).toEqual({ square: "Cf", was: "⬜", team: "🟦", line: "bins on Thursday" });
    expect(turfMoveOf("Cf⬜", "Cf🟦")?.line).toBe("");
  });

  it("is not a move when it does anything else", () => {
    for (const [quote, insert] of [
      ["Cf⬜", "Cg🟦"],
      ["Cf⬜", ""],
      ["Cf⬜", "Cf🟦\n\n# Mine now"],
      ["Rules", "No rules"],
      ["Cf⬜ | Cg⬜", "Cf🟦 | Cg🟦"],
    ])
      expect(turfMoveOf(quote, insert)).toBeNull();
  });
});

describe("the lines", () => {
  it("puts the newest first and drops the oldest once there are many", () => {
    let text = page;
    for (let i = 1; i <= 12; i++) text = withLine(text, "🟦 Sam", `line ${i}`);
    expect(turfLines(text)).toHaveLength(13);
    const kept = turfLines(withoutOldLines(text));
    expect(kept).toHaveLength(8);
    expect(kept[0]).toBe("🟦 Sam: line 12");
    expect(turfBoard(withoutOldLines(text)).size).toBe(120);
  });

  it("are plain words, without formatting, new lines or a team's sign", () => {
    expect(turfLine("**hi**\n\n# [x](y) | 🟥 there")).toBe("hi x(y) there");
    expect(turfLine("a".repeat(200))).toHaveLength(80);
    expect(turfName("🟥 Sam (bot)")).toBe("Sam bot");
  });

  it("refuses links and foul words", () => {
    expect(turfUnfit("see evil.com")).toMatch(/links/);
    expect(turfUnfit("https://x")).toMatch(/links/);
    expect(turfUnfit("what the FUCK")).toMatch(/friendly/);
    expect(turfUnfit("The hedge in Scunthorpe is 4.5 inches over")).toBeNull();
  });
});

describe("midnight", () => {
  it("records who held most and plays on with the same board", () => {
    const led = withSquare(page, "Ab", "⬜", "🟥");
    const next = withToday(led, NOW + 86_400_000);
    expect(turfDaysWon(next)).toEqual(["2026-12-27: 🟥 Blaze, with 5 squares"]);
    expect(next).toContain("Playing for 2026-12-28.");
    expect(turfBoard(next)).toEqual(turfBoard(led));
    expect(withToday(next, NOW + 86_400_000)).toBe(next);
  });

  it("names every team in a draw", () => {
    expect(turfDaysWon(withToday(page, NOW + 86_400_000))[0]).toMatch(/Blaze and .*Tide and .*Moss and .*Volt and .*Hex, with 4 squares each/);
  });
});
