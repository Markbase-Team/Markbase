// @vitest-environment jsdom
import "./setup";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDoc, listCommentThreads } from "@markbase/shared/docs";

// The Comment button on a real document: the words selected are the page's,
// and the document is markdown.

let doc = createDoc("");
const pool = { join: async () => ({ doc }), release: () => {} };
vi.mock("../../src/ui/doc-crdt-pool", () => ({ docCrdtPool: () => pool }));
const ports = {};
vi.mock("../../src/ui/ports", () => ({ useDocsPorts: () => ports }));

const { CrdtComments } = await import("../../src/ui/crdt-comments");

const BODY = "5 sample documents 这部分是不是需要我添加?";
const user = { name: "Ada", id: "u1" };

async function comment(quote: string) {
  render(<CrdtComments docId="d1" canComment selection={{ quote, from: 1, to: 5, version: 0 }} user={user} />);
  await screen.findByText("No comments yet.");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: BODY } });
  fireEvent.click(screen.getByTestId("add-comment"));
}

describe("the Comment button", () => {
  beforeEach(() => {
    doc = createDoc("We've included **five sample documents** in\nthe repository.\n");
  });

  it("comments on a passage with bold text and a wrapped line in it", async () => {
    await comment("We've included five sample documents in the repository.");
    expect(await screen.findByText(BODY)).toBeTruthy();
    expect(screen.getByTitle("Jump to this text").textContent).toBe("We've included five sample documents in the repository.");
    expect(listCommentThreads(doc)).toHaveLength(1);
    expect((screen.getAllByRole("textbox")[0] as HTMLTextAreaElement).value).toBe("");
  });

  it("says so, and keeps the text, when the passage cannot be found", async () => {
    await comment("Words that are gone.");
    expect(screen.getByRole("alert").textContent).toContain("Couldn’t place the comment");
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(BODY);
    expect(listCommentThreads(doc)).toHaveLength(0);
  });
});
