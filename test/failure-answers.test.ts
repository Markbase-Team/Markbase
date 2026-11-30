import { describe, it, expect, vi, beforeEach } from "vitest";
import { CALLER_HEADER, serializeCaller } from "@markbase/shared/auth";
import { UNEXPECTED_ANSWER, UPSTREAM_ANSWER } from "@markbase/shared/failure";

// The catch at the end of the attention handlers and routes: the caller gets
// the shared sentence and a code, the log gets what was thrown. The data layer
// is faked at the seam each one calls it through.

const server = {
  listBoards: vi.fn(),
  listItems: vi.fn(),
  clearBoard: vi.fn(),
  classifyUnreadEmails: vi.fn(),
};

vi.mock("../src/server/attention", () => ({
  listBoards: () => server.listBoards(),
  listItems: () => server.listItems(),
  createBoard: vi.fn(),
  updateBoard: vi.fn(),
  deleteBoard: vi.fn(),
  listFiledMessageIds: vi.fn(),
  updateItem: vi.fn(),
  reorderItems: vi.fn(),
  deleteItem: vi.fn(),
  clearBoard: vi.fn(),
  restoreItems: vi.fn(),
  classifyEmail: vi.fn(),
  applyDismissFeedback: vi.fn(),
  applyMoveFeedback: vi.fn(),
}));
vi.mock("../src/server", () => ({
  clearBoard: (id: string) => server.clearBoard(id),
  classifyUnreadEmails: () => server.classifyUnreadEmails(),
  isManualItem: () => false,
}));
vi.mock("@markbase/email/server", () => ({ getEmailAccount: vi.fn(), markMessageRead: vi.fn() }));

const { attentionBoardsHandler } = await import("../src/handlers/attention");
const clear = await import("../src/app/api/v1/attention/boards/[id]/clear/route");
const classify = await import("../src/app/api/v1/attention/classify-unread/route");
const cron = await import("../src/app/api/cron/classify-unread/route");

const authorize = async () => ({ ok: true as const, ownerId: "u1" });
const gated = (method = "POST") =>
  new Request("http://x/api/v1/attention", {
    method,
    headers: { [CALLER_HEADER]: serializeCaller({ via: "session", ownerId: "u1", email: null }) },
  });

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const fn of Object.values(server)) fn.mockReset();
});

describe("a handler whose data layer fails", () => {
  it("answers the shared sentence and logs the error", async () => {
    const down = new Error("db down");
    server.listBoards.mockRejectedValueOnce(down);
    server.listItems.mockResolvedValueOnce([]);
    const res = await attentionBoardsHandler(authorize)(new Request("http://x/api/v1/attention"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(error).toHaveBeenCalledWith("[attention] db down", down);
    error.mockRestore();
  });

  it("answers in full when the data layer answers", async () => {
    server.listBoards.mockResolvedValueOnce([{ id: "b1" }]);
    server.listItems.mockResolvedValueOnce([]);
    const res = await attentionBoardsHandler(authorize)(new Request("http://x/api/v1/attention"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ boards: [{ id: "b1" }], items: [] });
    error.mockRestore();
  });
});

describe("the routes", () => {
  it("clear: a board that cannot be cleared is the server's failure", async () => {
    const down = new Error("permission denied for table attention_items");
    server.clearBoard.mockRejectedValueOnce(down);
    const res = await clear.POST(gated(), { params: Promise.resolve({ id: "b1" }) });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(error).toHaveBeenCalledWith("[attention clear board] permission denied for table attention_items", down);
    error.mockRestore();
  });

  it("classify: a sweep that fails upstream says so without the upstream's words", async () => {
    const gmail = new Error("Gmail: 429 Too Many Requests for user a@b.c");
    server.classifyUnreadEmails.mockRejectedValueOnce(gmail);
    const res = await classify.POST(gated());
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: UPSTREAM_ANSWER, code: "upstream" });
    expect(error).toHaveBeenCalledWith("[attention classify-unread] Gmail: 429 Too Many Requests for user a@b.c", gmail);
    error.mockRestore();
  });

  it("cron classify: the same, behind the cron secret", async () => {
    process.env.CRON_SECRET = "s3cret";
    const gmail = new Error("Gmail 503");
    server.classifyUnreadEmails.mockRejectedValueOnce(gmail);
    const res = await cron.GET(new Request("http://x/api/cron/classify-unread", { headers: { authorization: "Bearer s3cret" } }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: UPSTREAM_ANSWER, code: "upstream" });
    expect(error).toHaveBeenCalledWith("[cron classify-unread] Gmail 503", gmail);
    error.mockRestore();
  });
});
