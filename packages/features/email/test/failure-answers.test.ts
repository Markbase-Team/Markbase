import { describe, it, expect, vi, beforeEach } from "vitest";
import { CALLER_HEADER, serializeCaller } from "@markbase/shared/auth";
import { UNEXPECTED_ANSWER, UPSTREAM_ANSWER } from "@markbase/shared/failure";

// The catch at the end of the inbox handlers, the OAuth start and the
// unsubscribe route: Gmail's words and Google's configuration go to the log,
// the caller gets the shared sentence and a code.

const gmail = { listInbox: vi.fn(), getMessage: vi.fn(), markMessageRead: vi.fn() };
const oauth = { buildConsentUrl: vi.fn() };
const account = { id: "a1", email: "a@b.c" };

vi.mock("../src/server/accounts", () => ({
  listEmailAccounts: vi.fn(async () => [account]),
  getEmailAccount: vi.fn(async (id: string) => (id === "a1" ? account : null)),
}));
vi.mock("../src/server/gmail", () => ({
  listInbox: (...args: [typeof account, string | undefined]) => gmail.listInbox(...args),
  getMessage: (...args: [typeof account, string]) => gmail.getMessage(...args),
  markMessageRead: (...args: [typeof account, string]) => gmail.markMessageRead(...args),
}));
vi.mock("../src/server/oauth", () => ({
  buildConsentUrl: (state: string) => oauth.buildConsentUrl(state),
  generateState: () => "st4te",
  connectGmailAccount: vi.fn(),
}));
vi.mock("../src/server", () => ({
  getEmailAccount: async (id: string) => (id === "a1" ? account : null),
  getMessage: (...args: [typeof account, string]) => gmail.getMessage(...args),
}));
vi.mock("../src/server/browser-agent", () => ({ runUnsubscribe: vi.fn() }));

const { inboxListHandler, inboxMessageHandler, inboxMarkReadHandler } = await import("../src/handlers/inbox");
const { oauthStartHandler } = await import("../src/handlers/oauth");
const unsubscribe = await import("../src/app/api/v1/inbox/unsubscribe/route");

const authorize = async () => ({ ok: true as const, ownerId: "u1" });
const caller = { [CALLER_HEADER]: serializeCaller({ via: "session", ownerId: "u1", email: null }) };

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const fn of [...Object.values(gmail), ...Object.values(oauth)]) fn.mockReset();
});

describe("the inbox handlers when Gmail fails", () => {
  it("list: 502, the shared sentence, Gmail's words in the log", async () => {
    const down = new Error("Gmail: 503 backendError");
    gmail.listInbox.mockRejectedValueOnce(down);
    const res = await inboxListHandler(authorize)(new Request("http://x/api/v1/inbox?account=a1"));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: UPSTREAM_ANSWER, code: "upstream" });
    expect(error).toHaveBeenCalledWith("[inbox read] Gmail: 503 backendError", down);
    error.mockRestore();
  });

  it("message: the same", async () => {
    const down = new Error("Gmail: 404 for m1");
    gmail.getMessage.mockRejectedValueOnce(down);
    const res = await inboxMessageHandler(authorize)(new Request("http://x/api/v1/inbox/message?account=a1&id=m1"));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: UPSTREAM_ANSWER, code: "upstream" });
    expect(error).toHaveBeenCalledWith("[inbox read] Gmail: 404 for m1", down);
    error.mockRestore();
  });

  it("mark read: the same", async () => {
    const down = new Error("Gmail: insufficient scope");
    gmail.markMessageRead.mockRejectedValueOnce(down);
    const res = await inboxMarkReadHandler(authorize)(
      new Request("http://x/api/v1/inbox/read", { method: "POST", body: JSON.stringify({ account: "a1", id: "m1" }) })
    );
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: UPSTREAM_ANSWER, code: "upstream" });
    expect(error).toHaveBeenCalledWith("[inbox mark read] Gmail: insufficient scope", down);
    error.mockRestore();
  });

  it("list: Gmail's page when it answers", async () => {
    gmail.listInbox.mockResolvedValueOnce({ messages: [], nextPageToken: null });
    const res = await inboxListHandler(authorize)(new Request("http://x/api/v1/inbox?account=a1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ messages: [], nextPageToken: null });
    error.mockRestore();
  });
});

describe("starting the Gmail sign-in without Google configured", () => {
  it("is the server's failure, said without the variable's name", async () => {
    const unset = new Error("GOOGLE_CLIENT_ID is not set");
    oauth.buildConsentUrl.mockImplementationOnce(() => {
      throw unset;
    });
    const res = await oauthStartHandler(authorize)(new Request("http://x/api/v1/inbox/oauth/start"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: UNEXPECTED_ANSWER, code: "unexpected" });
    expect(error).toHaveBeenCalledWith("[gmail oauth start] GOOGLE_CLIENT_ID is not set", unset);
    error.mockRestore();
  });
});

describe("the unsubscribe route", () => {
  it("answers an upstream failure with the shared sentence", async () => {
    const down = new Error("Gmail: 500 for m1");
    gmail.getMessage.mockRejectedValueOnce(down);
    const res = await unsubscribe.POST(
      new Request("http://x/api/v1/inbox/unsubscribe", {
        method: "POST",
        headers: caller,
        body: JSON.stringify({ account: "a1", id: "m1" }),
      })
    );
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: UPSTREAM_ANSWER, code: "upstream" });
    expect(error).toHaveBeenCalledWith("[inbox unsubscribe] Gmail: 500 for m1", down);
    error.mockRestore();
  });
});
