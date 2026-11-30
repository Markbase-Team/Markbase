import { describe, it, expect, vi, beforeEach } from "vitest";
import { UNEXPECTED_ANSWER } from "@markbase/shared/failure";

// Asking the model about a passage when the model call throws: the caller
// gets the shared sentence, the log gets the provider's words.

const llm = { chatJson: vi.fn() };
vi.mock("@markbase/server/llm", () => ({ chatJson: (...args: [object[]]) => llm.chatJson(...args) }));
vi.mock("../src/server", () => ({
  addReaderMessage: vi.fn(async () => ({ id: "m1" })),
  createReaderDocument: vi.fn(),
  createReaderHighlight: vi.fn(),
  createReaderSelection: vi.fn(),
  deleteReaderDocument: vi.fn(),
  deleteReaderHighlight: vi.fn(),
  deleteReaderMessage: vi.fn(),
  deleteReaderSelection: vi.fn(),
  getReaderDocument: vi.fn(),
  listReaderDocuments: vi.fn(),
  listReaderHighlights: vi.fn(),
  listReaderSelections: vi.fn(),
  setReaderDocumentLastPage: vi.fn(),
  updateReaderSelection: vi.fn(),
}));

const { readerAskHandler } = await import("../src/handlers/reader");

const authorize = async () => ({ ok: true as const, ownerId: "u1" });
const ask = (body: object) =>
  readerAskHandler(authorize).POST(new Request("http://x/api/v1/reader/ask", { method: "POST", body: JSON.stringify(body) }));

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  llm.chatJson.mockReset();
});

describe("readerAskHandler when the model call throws", () => {
  it("answers the shared sentence and logs the provider's words", async () => {
    const down = new Error("OpenRouter: 402 insufficient credits");
    llm.chatJson.mockRejectedValueOnce(down);
    const res = await ask({ quote: "a passage", question: "why?" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(error).toHaveBeenCalledWith("[reader ask] OpenRouter: 402 insufficient credits", down);
    error.mockRestore();
  });

  it("answers the model's answer when it has one", async () => {
    llm.chatJson.mockResolvedValueOnce({ answer: "Because." });
    const res = await ask({ quote: "a passage", question: "why?", selection_id: "s1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ answer: "Because.", messageId: "m1" });
    error.mockRestore();
  });
});
