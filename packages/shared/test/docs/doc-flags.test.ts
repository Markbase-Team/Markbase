import { describe, expect, it } from "vitest";
import {
  FLAG_LABELS,
  chunksOf,
  evidenceSig,
  extractionPrompt,
  factKeyOf,
  flagRank,
  flagFixPrompt,
  flaggedDocs,
  isFlagKind,
  isSignalSource,
  judgePrompt,
  parseStatements,
  parseVerdicts,
  planFlag,
  sameValue,
  uncheckedPlan,
  writerLine,
  type StatementPair,
  type StatementSide,
  type FlagView,
} from "../../src/docs/doc-flags";

// Flags, the part that touches nothing: what the model is asked, how its
// answers are read, and what a verdict becomes.

const side = (over: Partial<StatementSide>): StatementSide => ({
  id: "c1",
  docId: "d1",
  title: "Pricing",
  factKey: "pro.monthly.price",
  subject: "Pro monthly price",
  value: "$29",
  quote: "Pro is $29 a month.",
  asOf: "2026-12-01T10:00:00.000Z",
  deprecated: false,
  ...over,
});
const pair = (fresh: Partial<StatementSide>, known: Partial<StatementSide>): StatementPair => ({ fresh: side({ id: "new", docId: "d2", title: "Launch plan", ...fresh }), known: side(known) });

describe("the vocabulary", () => {
  it("knows a source and a kind from a word that is neither", () => {
    expect(isSignalSource("vault")).toBe(true);
    expect(isSignalSource("slack")).toBe(false);
    expect(isSignalSource(null)).toBe(false);
    expect(isFlagKind("conflict")).toBe(true);
    expect(isFlagKind("stale")).toBe(false);
    expect(isFlagKind(undefined)).toBe(false);
  });
});

describe("what a flag is called, and which is worse", () => {
  it("names each kind and ranks a conflict before outdated before unchecked", () => {
    expect(FLAG_LABELS).toEqual({ conflict: "Conflict", outdated: "Outdated", unchecked: "Unchecked" });
    expect(["unchecked", "conflict", "outdated"].sort((a, b) => flagRank(a as "conflict") - flagRank(b as "conflict"))).toEqual(["conflict", "outdated", "unchecked"]);
  });
});

describe("factKeyOf", () => {
  it("is the subject's words in lower case, joined by dots", () => {
    expect(factKeyOf("  Pro plan: monthly price! ")).toBe("pro.plan.monthly.price");
    expect(factKeyOf("Révision 2")).toBe("revision.2");
  });

  it("names a subject with no words", () => {
    expect(factKeyOf(" ?! ")).toBe("unnamed");
  });
});

describe("sameValue", () => {
  it("ignores case, spacing and a closing full stop", () => {
    expect(sameValue(" $29  a month.", "$29 A MONTH")).toBe(true);
    expect(sameValue("$29", "$39")).toBe(false);
  });
});

describe("chunksOf", () => {
  it("leaves front matter out and gives nothing for an empty body", () => {
    expect(chunksOf("---\nstatus: draft\n---\n\n")).toEqual([]);
    expect(chunksOf("---\nstatus: draft\n---\n\nOne.\n\nTwo.")).toEqual(["One.\n\nTwo."]);
  });

  it("cuts at blank lines when the text is longer than the limit", () => {
    expect(chunksOf("aaaa\n\nbbbb\n\ncc", 10)).toEqual(["aaaa\n\nbbbb", "cc"]);
  });

  it("cuts a single block that is longer than the limit where it stands", () => {
    expect(chunksOf("abcdefgh", 3)).toEqual(["abc", "def", "gh"]);
  });
});

describe("extractionPrompt", () => {
  it("asks for statements as JSON and names the document", () => {
    const [system, user] = extractionPrompt("Pricing", "Pro is $29.");
    expect(system.content).toContain('{"statements":[');
    expect(user.content).toBe("Document: Pricing\n\nPro is $29.");
    expect(extractionPrompt("", "x")[1].content).toContain("Document: Untitled");
  });
});

describe("parseStatements", () => {
  it("keeps whole statements, once each, up to the cap", () => {
    const raw = {
      statements: [
        { subject: " Pro price ", value: "$29", quote: "Pro is $29." },
        { subject: "pro price", value: "$29", quote: "Again, $29." },
        { subject: "Owner", value: "", quote: "Owner is." },
        { subject: "Owner", value: "Priya", quote: 7 },
        "not a statement",
        { subject: "Invite expiry", value: "7 days", quote: "Invites expire after 7 days." },
        { subject: "Seats", value: "5", quote: "Five seats." },
      ],
    };
    expect(parseStatements(raw, 2)).toEqual([
      { subject: "Pro price", value: "$29", quote: "Pro is $29." },
      { subject: "Invite expiry", value: "7 days", quote: "Invites expire after 7 days." },
    ]);
    expect(parseStatements(raw)).toHaveLength(3);
  });

  it("reads an answer that is not the shape asked for as no statements", () => {
    expect(parseStatements(null)).toEqual([]);
    expect(parseStatements(undefined)).toEqual([]);
    expect(parseStatements("statements")).toEqual([]);
    expect(parseStatements({ statements: "none" })).toEqual([]);
  });
});

describe("judgePrompt", () => {
  it("numbers the pairs and says when a document is deprecated", () => {
    const [system, user] = judgePrompt([pair({ value: "$39" }, { deprecated: true, title: "" }), pair({}, {})]);
    expect(system.content).toContain('{"verdicts":[');
    expect(user.content).toContain("Pair 1\nA: ");
    expect(user.content).toContain("Pair 2\n");
    expect(user.content).toContain('document "Untitled", stated 2026-12-01, document marked deprecated');
    expect(user.content).toContain('document "Launch plan", stated 2026-12-01;');
  });
});

describe("parseVerdicts", () => {
  it("gives one verdict per pair, unrelated where none was given", () => {
    const raw = { verdicts: [{ pair: 2, verdict: "conflicts" }, { pair: 9, verdict: "agrees" }, { pair: "1", verdict: "agrees" }, { pair: 3, verdict: "maybe" }, null] };
    expect(parseVerdicts(raw, 3)).toEqual(["unrelated", "conflicts", "unrelated"]);
  });

  it("reads an answer that is not the shape asked for as all unrelated", () => {
    expect(parseVerdicts(null, 2)).toEqual(["unrelated", "unrelated"]);
    expect(parseVerdicts(undefined, 1)).toEqual(["unrelated"]);
    expect(parseVerdicts({ verdicts: {} }, 1)).toEqual(["unrelated"]);
  });
});

describe("planFlag", () => {
  it("makes nothing of agreement, of unrelated statements, or of values that are the same after all", () => {
    expect(planFlag(pair({ value: "$39" }, {}), "agrees")).toBeNull();
    expect(planFlag(pair({ value: "$39" }, {}), "unrelated")).toBeNull();
    expect(planFlag(pair({ value: "$29." }, {}), "conflicts")).toBeNull();
  });

  it("makes a conflict with both sides, filed under the known statement's key", () => {
    const plan = planFlag(pair({ value: "$39", quote: "Pro launches at $39.", factKey: "pro.price", title: "" }, {}), "conflicts");
    expect(plan).toEqual({
      kind: "conflict",
      factKey: "pro.monthly.price",
      how: '"Untitled" says $39 (2026-12-01). "Pricing" says $29 (2026-12-01). Same fact, and neither document replaces the other.',
      evidence: [
        { docId: "d2", statementId: "new", role: "side", quote: "Pro launches at $39." },
        { docId: "d1", statementId: "c1", role: "side", quote: "Pro is $29 a month." },
      ],
    });
  });

  it("makes the earlier document outdated, whichever of the two is the new one", () => {
    const later = planFlag(pair({ value: "$39", asOf: "2026-12-03T00:00:00.000Z" }, {}), "supersedes");
    expect(later?.kind).toBe("outdated");
    expect(later?.evidence.map((e) => [e.docId, e.role])).toEqual([["d1", "outdated"], ["d2", "cause"]]);
    expect(later?.how).toBe('"Launch plan" says $39 (2026-12-03), which replaces what "Pricing" said on 2026-12-01: $29.');

    const earlier = planFlag(pair({ value: "$39", asOf: "2026-11-20T00:00:00.000Z" }, {}), "supersedes");
    expect(earlier?.evidence.map((e) => [e.docId, e.role])).toEqual([["d2", "outdated"], ["d1", "cause"]]);
  });
});

describe("writerLine", () => {
  it("names who the last change credits", () => {
    expect(writerLine(null)).toBe("nobody on record");
    expect(writerLine({ author: "Jessie" })).toBe("Jessie");
    expect(writerLine({})).toBe("a person");
    expect(writerLine({ author: "Jessie", agents: ["claude", "codex"] })).toBe("claude and codex");
    expect(writerLine({ author: "Jessie", agents: ["claude"], mixed: true })).toBe("Jessie with claude");
    expect(writerLine({ agents: ["claude"], mixed: true })).toBe("a person with claude");
  });
});

describe("uncheckedPlan", () => {
  it("is about the document, and stamped with its last change", () => {
    expect(uncheckedPlan("d1", "2026-12-02T18:09:00.000Z", { agents: ["claude"] })).toEqual({
      kind: "unchecked",
      factKey: "doc:d1",
      how: "No person has confirmed this since its text last changed on 2026-12-02. That change was written by claude.",
      evidence: [{ docId: "d1", statementId: null, role: "subject", quote: null }],
      stamp: "2026-12-02T18:09:00.000Z",
    });
    const plan = uncheckedPlan("d1", null, null);
    expect(plan.how).toBe("No person has confirmed this since its text last changed. That change was written by nobody on record.");
    expect(plan.stamp).toBe("");
  });
});

describe("evidenceSig", () => {
  it("is the same for the same sides in any order, and changes with a side or the stamp", () => {
    const a = { docId: "d1", role: "side", quote: "Pro is $29." };
    const b = { docId: "d2", role: "side", quote: " pro is $39. " };
    expect(evidenceSig([a, b])).toBe(evidenceSig([b, a]));
    expect(evidenceSig([a, b])).not.toBe(evidenceSig([a, { ...b, quote: "Pro is $49." }]));
    expect(evidenceSig([{ docId: null, role: "subject", quote: null }], "t1")).toBe("subject::@t1");
    expect(evidenceSig([{ docId: "d1", role: "subject", quote: null }])).toBe("subject:d1:");
  });
});

describe("flaggedDocs", () => {
  const flag = (over: Partial<FlagView>): FlagView => ({ id: "f", vault_id: "v", kind: "conflict", status: "open", how: "", found_at: "", evidence: [], ...over });

  it("lists each document once with all its kinds, the worst flagged first, then by title", () => {
    const docs = flaggedDocs([
      flag({ kind: "unchecked", evidence: [{ doc_id: "b", title: "Beta", role: "subject", quote: null }] }),
      flag({ kind: "unchecked", evidence: [{ doc_id: "a", title: "Alpha", role: "subject", quote: null }] }),
      flag({ kind: "outdated", evidence: [{ doc_id: "old", title: "Old", role: "outdated", quote: "q" }, { doc_id: "new", title: "New", role: "cause", quote: "q" }] }),
      flag({ kind: "conflict", evidence: [{ doc_id: "b", title: "Beta", role: "side", quote: "q" }, { doc_id: "c", title: "Gamma", role: "side", quote: "q" }, { doc_id: null, title: "", role: "side", quote: "a thread" }] }),
      flag({ kind: "conflict", evidence: [{ doc_id: "b", title: "Beta", role: "side", quote: "q2" }] }),
    ]);
    expect(docs).toEqual([
      { docId: "b", title: "Beta", kinds: ["conflict", "unchecked"] },
      { docId: "c", title: "Gamma", kinds: ["conflict"] },
      { docId: "old", title: "Old", kinds: ["outdated"] },
      { docId: "a", title: "Alpha", kinds: ["unchecked"] },
    ]);
  });

  it("is empty for no flags", () => {
    expect(flaggedDocs([])).toEqual([]);
  });
});

describe("flagFixPrompt", () => {
  const flag = (over: Partial<FlagView>): FlagView => ({ id: "f", vault_id: "v", kind: "conflict", status: "open", how: "Two documents give a different price.", found_at: "", evidence: [], ...over });

  it("asks the agent to settle a conflict, quoting every side and naming the open document", () => {
    const prompt = flagFixPrompt(
      flag({
        evidence: [
          { doc_id: "d1", title: "Pricing", role: "side", quote: "Pro is $29." },
          { doc_id: "d2", title: "", role: "side", quote: "Pro is $39." },
          { doc_id: "d3", title: "Notes", role: "side", quote: null },
        ],
      }),
      "d1",
    );
    expect(prompt.split("\n")).toEqual([
      "Markbase flagged a conflict between documents in this vault.",
      "Two documents give a different price.",
      "",
      '- "Pricing" (the document I have open) says: "Pro is $29."',
      '- "Untitled" says: "Pro is $39."',
      "",
      expect.stringContaining("ask me which is right before editing"),
    ]);
  });

  it("asks the agent to bring an outdated passage up to the newer document", () => {
    const prompt = flagFixPrompt(
      flag({
        kind: "outdated",
        how: "A newer document gives a later date.",
        evidence: [
          { doc_id: "old", title: "Launch plan", role: "outdated", quote: "Ships March 3." },
          { doc_id: "new", title: "Notes", role: "cause", quote: "Moved to April 14." },
        ],
      }),
      "new",
    );
    expect(prompt.split("\n")).toEqual([
      "Markbase flagged a passage in this vault as outdated.",
      "A newer document gives a later date.",
      "",
      "Outdated:",
      '- "Launch plan" says: "Ships March 3."',
      "Newer:",
      '- "Notes" (the document I have open) says: "Moved to April 14."',
      "",
      expect.stringContaining("update the outdated passage"),
    ]);
  });
});

