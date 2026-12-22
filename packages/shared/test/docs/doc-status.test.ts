import { describe, it, expect } from "vitest";
import {
  docStatus,
  lastMeaningfulChange,
  meaningOf,
  readCoreFields,
} from "../../src/docs/doc-status";
import { splitFrontmatter } from "../../src/docs/markdown";

const T = (iso: string) => Date.parse(iso);

describe("readCoreFields", () => {
  it("gives defaults when there is no front matter", () => {
    const { fields, warnings } = readCoreFields(null);
    expect(fields).toEqual({
      type: "doc",
      status: "stable",
      superseded_by: null,
      owner: null,
      audience: "both",
      covers: [],
      review_by: null,
    });
    expect(warnings).toEqual([]);
  });

  it("reads every core field", () => {
    const { frontmatter } = splitFrontmatter(
      [
        "---",
        "type: runbook",
        "status: deprecated",
        'superseded_by: "[[New runbook]]"',
        "owner: human:jessie",
        "audience: agent",
        "covers: src/billing/**",
        "review_by: 2026-12-31",
        "service: billing",
        "---",
        "body",
      ].join("\n"),
    );
    const { fields, warnings } = readCoreFields(frontmatter);
    expect(warnings).toEqual([]);
    expect(fields.type).toBe("runbook");
    expect(fields.status).toBe("deprecated");
    expect(fields.superseded_by).toBe("[[New runbook]]");
    expect(fields.owner).toBe("human:jessie");
    expect(fields.audience).toBe("agent");
    expect(fields.covers).toEqual(["src/billing/**"]);
    expect(T(fields.review_by!)).toBe(T("2026-12-31T00:00:00Z"));
  });

  it("reads a status or audience outside the choices as the default, quietly", () => {
    const { fields, warnings } = readCoreFields({ status: "current", audience: "robots" });
    expect(fields.status).toBe("stable");
    expect(fields.audience).toBe("both");
    expect(warnings).toEqual([]);
  });

  it("keeps going on values of the wrong shape, with a warning for each", () => {
    const { fields, warnings } = readCoreFields({
      status: ["draft"],
      review_by: "next week",
      superseded_by: "[[Other]]",
    });
    expect(fields.status).toBe("stable");
    expect(fields.review_by).toBeNull();
    expect(warnings.map((w) => w.field).sort()).toEqual(["review_by", "status", "superseded_by"]);
    expect(warnings.find((w) => w.field === "status")?.message).toBe("`status` should be text.");
  });

  it("never reads a confirmation from front matter, and says so", () => {
    const { warnings } = readCoreFields({ verified: [{ by: "human:jessie", at: "2026-11-01" }] });
    expect(warnings).toEqual([expect.objectContaining({ field: "verified" })]);
  });

  it("rejects a date-time without an offset", () => {
    const { fields, warnings } = readCoreFields({ review_by: "2026-12-31T10:00:00" });
    expect(fields.review_by).toBeNull();
    expect(warnings).toHaveLength(1);
  });
});

describe("meaningful changes", () => {
  it("ignores front matter, formatting and wrapping", () => {
    const a = "---\nstatus: draft\n---\n\nThe **service** fails over.";
    const b = "---\nstatus: stable\nowner: human:a\n---\n\nThe *service*\nfails over.";
    expect(meaningOf(a)).toBe(meaningOf(b));
    expect(meaningOf(a)).not.toBe(meaningOf("The service fails back."));
  });

  it("counts a link that points somewhere else", () => {
    expect(meaningOf("See [the dashboard](https://a.example).")).not.toBe(meaningOf("See [the dashboard](https://b.example)."));
  });

  it("is the newest version that changed what the document says, with who made it", () => {
    const versions = [
      { at: 1, content: "one", author: "Jessie" },
      { at: 2, content: "two", author: "Jessie", agents: ["claude"] },
      { at: 3, content: "**two**", author: "Sam" },
      { at: 4, content: "---\nowner: human:a\n---\n\ntwo", author: "Sam" },
    ];
    expect(lastMeaningfulChange(versions)).toEqual({ index: 1, at: 2, author: "Jessie", agents: ["claude"], mixed: undefined });
    expect(lastMeaningfulChange([{ at: 5, content: "x" }])?.at).toBe(5);
    expect(lastMeaningfulChange([])).toBeNull();
  });
});

describe("docStatus", () => {
  const body = "# Runbook\n\nRestart the worker.";

  it("is unverified with no confirmations", () => {
    expect(docStatus(body, lastMeaningfulChange([{ at: T("2026-11-01T00:00:00Z"), content: body }]), []).trust).toBe("unverified");
  });

  it("counts only confirmations made since the last meaningful change", () => {
    const versions = [
      { at: T("2026-11-01T00:00:00Z"), content: "# Runbook\n\nRestart the server." },
      { at: T("2026-11-20T00:00:00Z"), content: body },
    ];
    const report = docStatus(body, lastMeaningfulChange(versions), [
      { by: "human:jessie", at: "2026-11-10T00:00:00Z" },
      { by: "agent:claude", at: "2026-11-21T00:00:00Z" },
    ]);
    expect(report.last_meaningful_change).toBe("2026-11-20T00:00:00.000Z");
    expect(report.current_confirmations.map((c) => c.by)).toEqual(["agent:claude"]);
    expect(report.trust).toBe("agent_confirmed");
  });

  it("is human_confirmed when a person confirmed the current text", () => {
    const report = docStatus(body, lastMeaningfulChange([{ at: T("2026-11-20T00:00:00Z"), content: body }]), [
      { by: "agent:claude", at: "2026-11-21T00:00:00Z" },
      { by: "human:jessie", at: "2026-11-22T00:00:00Z" },
    ]);
    expect(report.trust).toBe("human_confirmed");
  });

  it("ignores a confirmation typed into front matter", () => {
    const md = `---\nverified:\n  - { by: human:jessie, at: 2026-11-22T00:00:00Z }\n---\n\n${body}`;
    expect(docStatus(md, lastMeaningfulChange([{ at: T("2026-11-20T00:00:00Z"), content: md }]), []).trust).toBe("unverified");
  });

  it("needs review from review_by on", () => {
    const md = `---\nreview_by: 2026-12-01\n---\n\n${body}`;
    expect(docStatus(md, null, [], T("2026-11-30T23:59:59Z")).needs_review).toBe(false);
    expect(docStatus(md, null, [], T("2026-12-01T00:00:00Z")).needs_review).toBe(true);
  });
});
