import { describe, it, expect, vi, beforeEach } from "vitest";
import { UNEXPECTED_ANSWER } from "@markbase/shared/failure";

// Asking the model about a term when the model call throws: the caller gets
// the shared sentence, the log gets the provider's words.

const llm = { chatJson: vi.fn() };
vi.mock("@markbase/server/llm", () => ({ chatJson: (...args: [object[]]) => llm.chatJson(...args) }));
vi.mock("../src/server", () => ({
  addTermMessage: vi.fn(async () => ({ id: "m1" })),
  createTerm: vi.fn(),
  deleteTerm: vi.fn(),
  deleteTermMessage: vi.fn(),
  getTerm: vi.fn(async (id: string) => (id === "t1" ? { id: "t1", term: "CRDT", definition: "" } : null)),
  listTerms: vi.fn(),
}));

const { termAskHandler } = await import("../src/handlers/terms");

const ask = (question: string) =>
  termAskHandler.POST(new Request("http://x/api/v1/terms/t1/ask", { method: "POST", body: JSON.stringify({ question }) }), "t1");

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  llm.chatJson.mockReset();
});

describe("termAskHandler when the model call throws", () => {
  it("answers the shared sentence and logs the provider's words", async () => {
    const down = new Error("OpenRouter: 401 invalid api key sk-or-…");
    llm.chatJson.mockRejectedValueOnce(down);
    const res = await ask("why?");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(error).toHaveBeenCalledWith("[terms ask] OpenRouter: 401 invalid api key sk-or-…", down);
    error.mockRestore();
  });

  it("answers the model's answer when it has one", async () => {
    llm.chatJson.mockResolvedValueOnce({ answer: "Because." });
    const res = await ask("why?");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ answer: "Because.", messageId: "m1" });
    error.mockRestore();
  });
});
