import { beforeEach, describe, expect, it, vi } from "vitest";

// /d/<token> on a guest link: a server page that hands the document to the
// editor, a client component. React refuses any object that is not plain
// there, and the page answered 500 for every guest link while it passed
// ProseMirror's own JSON, whose `attrs` have no prototype.

const link = { id: "l1", doc_id: "d1", token: "tok", mode: "guest", capability: "viewer", created_by: "u1" };
const doc = { id: "d1", title: "Launch plan", version: 3, content: "# Launch plan\n", owner_id: "u1" };
const getLinkByToken = vi.fn(async (_token: string): Promise<typeof link | null> => link);

const getUserDisplay = vi.fn(async (id: string) => ({ name: `name-of(${id})`, email: null }));

vi.mock("@markbase/docs/server", () => ({
  getLinkByToken: (token: string) => getLinkByToken(token),
  getDocument: async () => doc,
  getUserDisplay: (id: string) => getUserDisplay(id),
  grantMember: vi.fn(),
}));
vi.mock("@markbase/docs/ui/guest-doc", () => ({ GuestDoc: () => null }));
vi.mock("@/components/auth-form", () => ({ AuthForm: () => null }));
vi.mock("@/lib/supabase/server", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/supabase/auth-providers", () => ({ authProviders: async () => ({ google: true }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  redirect: vi.fn(),
}));

/** Every object in a value, itself included. */
function objectsIn(value: unknown): object[] {
  if (typeof value !== "object" || value === null) return [];
  return [value, ...Object.values(value).flatMap(objectsIn)];
}

async function open() {
  const { default: ShareLinkPage } = await import("@/app/d/[token]/page");
  return ShareLinkPage({ params: Promise.resolve({ token: "tok" }) });
}

describe("a guest share link", () => {
  beforeEach(() => getLinkByToken.mockResolvedValue(link));

  it("gives the editor only plain objects, which React can pass to it", async () => {
    const { props } = await open();
    const odd = objectsIn(props).filter(
      (o) => !Array.isArray(o) && Object.getPrototypeOf(o) !== Object.prototype
    );
    expect(odd).toEqual([]);
  });

  it("opens the document at the link's own access level", async () => {
    const { props } = await open();
    expect(props).toMatchObject({
      docId: "d1",
      capability: "viewer",
      shareToken: "tok",
      tabDocs: [{ id: "d1", title: "Launch plan", version: 3, seedMarkdown: "# Launch plan\n" }],
    });
  });

  it("is not found once the link is revoked", async () => {
    getLinkByToken.mockResolvedValue(null);
    await expect(open()).rejects.toThrow("not found");
  });
});

describe("a member share link, signed out", () => {
  it("says who made the link invited them, who may be an editor and not the owner", async () => {
    getLinkByToken.mockResolvedValue({ ...link, mode: "member", capability: "editor", created_by: "editor_1" });
    const { props } = await open();
    expect(props.children.props.title).toBe("name-of(editor_1) invited you to edit");
  });
});
