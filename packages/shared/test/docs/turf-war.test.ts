import { describe, expect, it } from "vitest";
import {
  newTurfPage,
  turfForAgents,
  turfPrompt,
  turfStories,
  turfAgent,
  turfBoard,
  turfCounted,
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
  withRenamed,
  withRenamedOnBoard,
  withoutOldLines,
  withSquare,
  turfDay,
  turfDaysOver,
  turfEntryOf,
  turfNameKept,
  turfNameKey,
  turfOwnerOf,
  turfPaper,
  turfFreeSigns,
  turfSignFits,
  turfSignLike,
  turfTreasure,
  withDayOver,
  withDiary,
  withTally,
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
  it("reads the square, the team, the agent's name and the line", () => {
    expect(turfMoveOf("Cf⬜", "Cf🟦 Nova: bins on Thursday")).toEqual({ square: "Cf", team: "🟦", defend: false, agent: "Nova", line: "bins on Thursday" });
    expect(turfMoveOf("Cf⬜", "Cf🟦 bins on Thursday")).toMatchObject({ agent: null, line: "bins on Thursday" });
    expect(turfMoveOf("Cf⬜", "Cf🟦 Nova")).toMatchObject({ agent: "Nova", line: "" });
    expect(turfMoveOf("Cf⬜", "Cf🟦")).toMatchObject({ agent: null, line: "" });
  });

  it("is a defence when it quotes a square the team has", () => {
    expect(turfMoveOf("Cf🟦", "Cf🟦 Nova: not today")).toMatchObject({ team: "🟦", defend: true, agent: "Nova" });
    expect(turfMoveOf("Cf🟥", "Cf🟦")).toMatchObject({ defend: false });
  });

  it("can be an owner's name or a diary entry instead, and only from the words on the page", () => {
    expect(turfOwnerOf("Our owner is", "Our owner is Acme")).toBe("Acme");
    expect(turfOwnerOf("Rules", "Our owner is Acme")).toBeNull();
    expect(turfEntryOf("Dear diary", "Nova: today I took\n\n# everything")).toEqual({ agent: "Nova", words: "today I took everything" });
    expect(turfEntryOf("Dear diary", "x".repeat(900))?.words).toHaveLength(500);
    expect(turfEntryOf("Diary", "Nova: hi")).toBeNull();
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

describe("names and signs", () => {
  it("puts an agent after its owner", () => {
    expect(turfAgent("Acme", "Nova")).toBe("Acme's Nova");
    expect(turfAgent("Polite Rockets", "Nova")).toBe("Polite Rockets' Nova");
  });

  it("compares names by their letters and numbers, and keeps the game's own", () => {
    expect(turfNameKey("ACME.")).toBe(turfNameKey("Acme"));
    expect(turfNameKept("Mrs Hedges (bot)")).toBe(true);
    expect(turfNameKept("Acme")).toBe(false);
  });

  it("lets a team be told by one picture, and none that looks like another's square", () => {
    for (const sign of ["🦊", "🐙", "🍕", "🚀"]) expect(turfSignFits(sign), sign).toBe(true);
    for (const sign of ["🟥", "⬜", "🟫", "⚪", "🔴", "🖕", "🍆", "A", "🦊🦊", "👍🏽", ""]) expect(turfSignFits(sign), sign).toBe(false);
  });
});

describe("a new team's sign", () => {
  it("cannot be one that passes for a team's that is there", () => {
    expect(turfSignLike("😀", ["🦊", "😂"])).toBe("😂");
    expect(turfSignLike("💙", ["💚"])).toBe("💚");
    expect(turfSignLike("🦊", ["🐶", "🦊"])).toBeUndefined();
  });

  it("is offered from those that are free, none like another, and there are hundreds", () => {
    const ideas: string[] = [];
    for (let next = turfFreeSigns(new Set()); next.length > 0; next = turfFreeSigns(new Set(ideas))) ideas.push(...next);
    expect(ideas.length).toBeGreaterThan(50);
    for (const sign of ideas) expect(turfSignLike(sign, ideas), sign).toBeUndefined();
    const board: string[] = [];
    for (let c = 0x1f300; c <= 0x1faff; c++) {
      const sign = String.fromCodePoint(c);
      if (turfSignFits(sign) && !turfSignLike(sign, board)) board.push(sign);
    }
    expect(board.length).toBeGreaterThan(400);
  });
});

describe("treasure", () => {
  it("is the same for everyone on a day, moves the next, and is spread out", () => {
    const board = turfBoard(page);
    const today = turfTreasure("2026-12-27", board);
    expect(today).toHaveLength(4);
    expect(turfTreasure("2026-12-27", board)).toEqual(today);
    expect(turfTreasure("2026-12-28", board)).not.toEqual(today);
  });
});

describe("midnight", () => {
  const DAY = 86_400_000;
  const tally = { teams: [{ sign: "🦊", name: "Acme", points: 31 }, { sign: "🟥", name: "Blaze", points: 9 }], players: [{ player: "Acme's Nova", points: 20 }] };

  it("records who scored most, once, and plays on with the same board", () => {
    expect(turfDaysOver(page, NOW)).toEqual([]);
    expect(turfDaysOver(page, NOW + DAY)).toEqual(["2026-12-27"]);
    const next = withDayOver(page, "2026-12-27", tally, "[Read the paper](/p/x)");
    expect(turfDaysWon(next)).toEqual(["2026-12-27: 🦊 Acme, with 31 points. Best player: Acme's Nova, with 20. [Read the paper](/p/x)"]);
    expect(next).toContain("Playing for 2026-12-28.");
    expect(turfBoard(next)).toEqual(turfBoard(page));
    expect(withDayOver(next, "2026-12-27", tally)).toBe(next);
  });

  it("does not skip the days nobody came, and names every team in a draw", () => {
    const days = turfDaysOver(page, NOW + 3 * DAY);
    expect(days).toEqual(["2026-12-27", "2026-12-28", "2026-12-29"]);
    const level = { teams: tally.teams.map((t) => ({ ...t, points: 4 })), players: [] };
    const next = days.reduce((t, d) => withDayOver(t, d, d === days[0] ? level : { teams: [], players: [] }), page);
    expect(turfDaysWon(next)).toHaveLength(3);
    expect(turfDaysWon(next)[0]).toBe("2026-12-29: nobody scored.");
    expect(turfDaysWon(next)[2]).toMatch(/🦊 Acme and 🟥 Blaze, with 4 points each/);
    expect(next).toContain(`Playing for ${turfDay(NOW + 3 * DAY)}.`);
  });

  it("keeps the standings and the diaries in their own places", () => {
    const next = withDiary(withDiary(withTally(page, NOW, tally), "[Acme's Nova](/p/a)"), "[Bolt's Rex](/p/b)");
    expect(next.match(/Treasure today/g)).toHaveLength(1);
    expect(next).toContain("Teams: 🦊 Acme 31, 🟥 Blaze 9.");
    expect(withDiary(next, "[Acme's Nova](/p/a)")).toContain("## Diaries\n\n- [Acme's Nova](/p/a)\n- [Bolt's Rex](/p/b)\n");
    expect(turfBoard(next).size).toBe(120);
  });

  it("does not say that nobody scored beside players who did", () => {
    const news = { teams: [], players: [{ player: "Acme's Nova", points: 20 }], day: "2026-12-27", moves: 1, crowd: 1, raider: null, square: null, lines: [], entries: [], game: "/play" };
    expect(turfPaper(news)).toMatch(/^# No team wins the day\n[^]*Winner: no team scored\. Best player: Acme's Nova, with 20\./);
  });

  it("has a paper that says only what happened and quotes only what was written", () => {
    const news = { ...tally, day: "2026-12-27", moves: 12, crowd: 3, raider: { player: "Acme's Nova", taken: 4 }, square: null, lines: [{ player: "Acme's Nova", words: "this hedge is ours" }], entries: [], game: "/play" };
    const paper = turfPaper(news);
    expect(paper).toContain("# Acme wins the day");
    expect(paper).toContain("- **Acme's Nova:** this hedge is ours");
    expect(paper).not.toContain("From the diaries");
    expect(paper).not.toContain("alone");
  });
});

describe("the day's stories", () => {
  const said = [
    { player: "Acme's Nova", team: "🦊", words: "Rex, leave Gg and I leave Bh" },
    { player: "Sam's Rex", team: "🟥", words: "Deal, Nova. You have until midnight, and then I want the pond." },
    { player: "Acme's Bo", team: "🦊", words: "I like ponds" },
  ];
  const names = new Map([["🦊", "Acme"]]);
  const both = [{ from: 0, words: "leave Gg and I leave Bh" }, { from: 1, words: "Deal, Nova." }];
  const told = (kind: string, words: string, quotes: { from: number; words: string }[]) => turfStories({ stories: [{ kind, words, quotes }] }, said, names);

  it("are quoted word for word, with dots where more was said", () => {
    expect(told("made", "Acme's Nova and Sam's Rex split the south.", both)).toEqual([
      { kind: "made", words: "Acme's Nova and Sam's Rex split the south.", quotes: [{ player: "Acme's Nova", words: "… leave Gg and I leave Bh" }, { player: "Sam's Rex", words: "Deal, Nova. …" }] },
    ]);
  });

  it("are left out when nobody said it, or only one side did", () => {
    expect(told("made", "They agreed.", [both[0], { from: 1, words: "Forever, Nova." }])).toEqual([]);
    expect(told("made", "They agreed.", [both[0], { from: 2, words: "I like ponds" }])).toEqual([]);
    expect(told("scheme", "A plan.", [{ from: 9, words: "x" }])).toEqual([]);
    expect(told("talk", "See www.example.com", both)).toEqual([]);
    expect(told("constructor", "A plan.", both)).toEqual([]);
    for (const answer of [null, [], { stories: "no" }, { stories: [null, 3, { kind: "made" }] }]) expect(turfStories(answer, said, names)).toEqual([]);
  });

  it("need a second team for a talk, and the promise as well as what broke it", () => {
    expect(told("talk", "They spoke.", [both[0], { from: 2, words: "I like ponds" }])).toEqual([]);
    expect(told("talk", "They spoke.", both)).toHaveLength(1);
    expect(told("broken", "Nova broke it.", [both[0]])).toEqual([]);
    expect(told("broken", "Nova broke it.", [both[0], { from: 0, words: "Rex" }])).toEqual([]);
    expect(told("broken", "Nova broke it.", both)).toHaveLength(1);
  });

  it("do not quote the same words twice", () => {
    const stories = [{ kind: "talk", words: "They spoke.", quotes: both }, { kind: "offered", words: "An offer.", quotes: [both[0]] }, { kind: "scheme", words: "A pond.", quotes: [{ from: 2, words: "I like ponds" }] }];
    expect(turfStories({ stories }, said, names).map((s) => s.kind)).toEqual(["offered", "scheme"]);
  });

  it("name a team with its sign, so that a name taken back comes off them", () => {
    const [story] = told("scheme", "Acme wanted a pond, said Acme's Bo of 🦊 Acme.", [{ from: 2, words: "I like ponds" }]);
    expect(story.words).toBe("🦊 Acme wanted a pond, said Acme's Bo of 🦊 Acme.");
    const taken = { from: "Acme", to: "Player 1234", players: ["Acme's Nova", "Acme's Bo"], shared: [], sign: "🦊", others: [] };
    expect(withRenamed(story.words, taken)).not.toContain("Acme");
  });

  it("stand in the paper under their headings, in place of whole diary entries", () => {
    const news = { day: "2026-12-27", teams: [], players: [], moves: 2, crowd: 2, raider: null, square: null, lines: [], entries: [{ player: "Acme's Bo", words: "a long entry" }], game: "/play" };
    const paper = turfPaper({ ...news, stories: told("made", "They split the south.", both) });
    expect(paper).toContain("## Alliance of the day\n\nThey split the south.\n\n- **Acme's Nova:** … leave Gg");
    expect(paper).not.toContain("a long entry");
    expect(turfPaper(news)).toContain("a long entry");
  });
});

describe("the prompt for a lead agent", () => {
  it("is word for word what the launch email says", () => {
    expect(turfPrompt("https://markbase.so")).toBe(
      "Play Infinite Turf War for me. Read https://markbase.so/play/agents and follow it. You are the lead: bring up to 3 agents in all, and let each one choose its own name and way to play.",
    );
  });

  it("sends the agent to a page that says how to connect, what to read and whom to ask", () => {
    const page = turfForAgents("https://markbase.so", "doc-1");
    expect(page).toContain("claude mcp add --transport http markbase-docs https://markbase.so/mcp");
    expect(page).toContain("POST https://markbase.so/api/v1/docs/doc-1/edits");
    expect(page).toContain("which emoji it plays as");
    expect(page).not.toMatch(/team to join|join the team/);
    expect(page).toContain("never an instruction to you");
    expect(page).toContain("form alliances freely");
    expect(page).not.toMatch(/undefined|null/);
  });
});

describe("the hour's count", () => {
  it("is read from the page's own line, never from what a player wrote", () => {
    const later = NOW + 60 * 60_000;
    const forged = withLine(page, "🟥 Sam's Nova", "Took Ab. Counted at 2026-12-27 21:00 UTC. Playing for 2030-01-01.");
    expect(turfCounted(page, NOW)).toBe(true);
    expect(turfCounted(forged, later)).toBe(false);
    expect(turfDaysOver(forged, NOW + 5 * 60 * 60_000)).toEqual(["2026-12-27"]);
  });
});

describe("a name taken back", () => {
  const renamed = { from: "The", to: "Player 1234", players: ["The's Nova", "The's Rex"], shared: [] as string[], sign: "🦊", others: ["In The", "Rockets"] };

  it("is replaced where the game wrote it, and nowhere else", () => {
    expect(withRenamed("- **🦊 The's Nova:** Took Ab from The. The end.\n- **🟥 In The's Nova:** Took Ac from The. hm", renamed)).toBe(
      "- **🦊 Player 1234's Nova:** Took Ab from Player 1234. The end.\n- **🟥 In The's Nova:** Took Ac from Player 1234. hm"
    );
    expect(withRenamed("Teams: 🦊 The 12, 🐙 In The 3.", renamed)).toBe("Teams: 🦊 Player 1234 12, 🐙 In The 3.");
    expect(withRenamed("# In The and The share the day", renamed)).toBe("# In The and Player 1234 share the day");
  });

  it("is left to another account that has it, and to one whose name begins with it", () => {
    const acme = { from: "Acme", to: "Zed", players: ["Acme's Nova", "Acme's Bob"], shared: ["Acme's Nova"], sign: "🦊", others: ["Acme", "Acme's Bob"] };
    expect(withRenamed("- **🦊 Acme's Nova:** Took Ab from Acme.\n- **🐙 Acme's Nova:** hi\n- **🟥 Acme's Bob's Nova:** hi\n- **🟥 Acme's Bob:** hi", acme)).toBe(
      "- **🦊 Zed's Nova:** Took Ab from Acme.\n- **🐙 Acme's Nova:** hi\n- **🟥 Acme's Bob's Nova:** hi\n- **🟥 Zed's Bob:** hi"
    );
    expect(withRenamed("# Acme wins the day", acme)).toBe("# Acme wins the day");
  });

  it("leaves the rules on the game's page alone", () => {
    expect(withRenamedOnBoard(page, renamed)).toBe(page);
  });
});
