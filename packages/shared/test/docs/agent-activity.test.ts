import { describe, expect, it } from "vitest";
import { agentActivity, AgentsHere, DRAFT_LIMIT, LIVE_FOR_MS } from "../../src/docs";

describe("what an agent is doing", () => {
  it("is read from the channel only when it is one, and cut to size", () => {
    for (const bad of [null, "x", [], {}, { who: "", doing: "reading" }, { who: "A", doing: "dancing" }, { who: 3, doing: "reading" }]) {
      expect(agentActivity(bad as never)).toBeNull();
    }
    expect(agentActivity({ who: "A", doing: "writing", quote: 4, draft: "x".repeat(DRAFT_LIMIT + 9), more: 1 })).toEqual({ who: "A", doing: "writing", draft: "x".repeat(DRAFT_LIMIT) });
  });

  it("is known only while it was heard: after that the agent is here, with no word for what it does", () => {
    const here = new AgentsHere();
    here.heard({ who: "A", doing: "reading" }, 0);
    expect(here.at(1_000)).toMatchObject([{ name: "A", doing: "reading" }]);
    expect(here.at(10_000)).toMatchObject([{ name: "A", doing: null }]);
    here.heard({ who: "A", doing: "thinking", quote: "Budget" }, 10_000);
    expect(here.at(60_000)).toMatchObject([{ doing: "thinking", quote: "Budget" }]);
    expect(here.at(10_001 + LIVE_FOR_MS)).toEqual([]);
  });

  it("ends when the edit lands, even if word of that edit comes after it", () => {
    const here = new AgentsHere();
    here.heard({ who: "A", doing: "writing", quote: "x", draft: "so far" }, 0);
    here.wrote("A", 100);
    here.heard({ who: "A", doing: "writing", quote: "x" }, 150);
    expect(here.at(200)).toMatchObject([{ doing: null, quote: null, draft: null }]);
    here.heard({ who: "A", doing: "writing", quote: "y" }, 5_000);
    expect(here.at(5_001)).toMatchObject([{ doing: "writing", quote: "y" }]);
  });

  it("keeps a draft in sight while its edit is being saved", () => {
    const here = new AgentsHere();
    here.heard({ who: "A", doing: "writing", quote: "x", draft: "so far" }, 0);
    here.heard({ who: "A", doing: "writing", quote: "x" }, 50);
    expect(here.at(60)).toMatchObject([{ draft: "so far" }]);
    here.heard({ who: "A", doing: "writing", quote: "elsewhere" }, 70);
    expect(here.at(80)).toMatchObject([{ draft: null }]);
  });

  it("stops at a refused edit, and an agent that says it is gone is not here", () => {
    const here = new AgentsHere();
    here.heard({ who: "A", doing: "writing", quote: "x" }, 0);
    here.heard({ who: "A", doing: "here" }, 10);
    expect(here.at(20)).toMatchObject([{ name: "A", doing: null }]);
    here.heard({ who: "A", doing: "gone" }, 30);
    expect(here.at(40)).toEqual([]);
  });
});
