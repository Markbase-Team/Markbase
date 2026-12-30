import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Json } from "@markbase/shared/json";
import type { ModelAnswer } from "@markbase/server/llm";

// A template written from a person's words. The model is a stand-in, so nothing here costs money.

const rpc = vi.fn<(name: string, args: { account: string }) => Promise<{ data: boolean | null; error: Error | null }>>();
const askJson = vi.fn<() => Promise<ModelAnswer<Json>>>();
vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => ({ rpc }) } }));
vi.mock("@markbase/server/llm", () => ({ askJson: () => askJson() }));

const { draftTemplate, templateIn } = await import("../src/server/template-draft");

const ANSWER = { about: "Who we talked to.", readers: "team", lists: true, sections: [{ heading: "Customers", asks: "One line each, with the date." }] };
const TEXT = "---\nreaders: team\nlines: 60\n---\n\n> Who we talked to.\n\n## Customers\n\n> One line each, with the date.\n";

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: true, error: null });
  askJson.mockReset().mockResolvedValue({ ok: true, value: ANSWER });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("a template from a person's words", () => {
  it("is laid out by code", async () => {
    expect(await draftTemplate("u1", "Customers", "Who we talked to")).toEqual({ content: TEXT });
    expect(rpc).toHaveBeenCalledWith("may_draft_template", expect.objectContaining({ account: "u1" }));
  });

  it("is a template whatever the model wrote in its answer", () => {
    const messy = { ...ANSWER, readers: "outside", lists: "no", sections: ["x", { heading: "## Customers", asks: "> One\n\n## Two" }, { heading: "customers", asks: "Again." }, { heading: "Empty", asks: " " }] };
    expect(templateIn(messy)).toBe("---\nreaders: outside\n---\n\n> Who we talked to.\n\n## Customers\n\n> One ## Two\n");
    expect([null, [], { ...ANSWER, about: 1 }, { ...ANSWER, sections: [] }, { ...ANSWER, sections: "x" }].map((a) => templateIn(a as Json))).toEqual([null, null, null, null, null]);
    expect(templateIn({ ...ANSWER, sections: Array.from({ length: 30 }, (_, i) => ({ heading: `H${i}`, asks: "A." })) })!.match(/^## /gm)).toHaveLength(10);
  });

  it("asks no model once the day's drafts are used", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await draftTemplate("u1", "A", "b")).toEqual({ refused: "too_many_today" });
    expect(askJson).not.toHaveBeenCalled();
    rpc.mockResolvedValue({ data: null, error: new Error("down") });
    await expect(draftTemplate("u1", "A", "b")).rejects.toThrow("down");
  });

  it("says so when there is no answer, or none that can be used", async () => {
    askJson.mockResolvedValueOnce({ ok: false, why: "refused", detail: "no key" }).mockResolvedValueOnce({ ok: true, value: {} });
    expect(await draftTemplate("u1", "A", "b")).toEqual({ refused: "no_answer" });
    expect(await draftTemplate("u1", "A", "b")).toEqual({ refused: "no_answer" });
  });
});
