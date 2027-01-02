import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@markbase/shared/api-client";
import { fileOf } from "@markbase/shared/docs/office-file";

// What an import sends, in which order, and what it says when a part is refused.

const json = vi.fn();
const upload = vi.fn();
vi.mock("@markbase/shared/api-client", async (original) => ({ ...(await original<typeof import("@markbase/shared/api-client")>()), api: { json: (...a: [string, RequestInit?]) => json(...a) } }));
vi.mock("@markbase/shared/docs", async (original) => ({ ...(await original<typeof import("@markbase/shared/docs")>()), uploadAssetFile: (_: object, f: { name: string }) => upload(f) }));
vi.mock("../src/ui/read-office", async (original) => ({
  ...(await original<typeof import("../src/ui/read-office")>()),
  readOfficeFile: async () => ({ ...read }),
}));
const read = { markdown: "", scanned: false };
const { importOfficeFile } = await import("../src/ui/import-office");

const report = new File(["x"], "Report (1).pdf");
const sent = () => json.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string) as { check?: boolean; content: string });

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(read, { markdown: "# Report\n\nRevenue grew.\n", scanned: false });
  json.mockImplementation(async (_: string, init: RequestInit) => ((JSON.parse(init.body as string) as { check?: boolean }).check ? { fits: true } : { doc: { id: "d1" } }));
  upload.mockImplementation(async ({ name }: { name: string }) => ({ ok: true, asset: { path: `assets/${name}`, url: null } }));
});

describe("importing a file", () => {
  it.each([
    ["Report (1).pdf", "pdf_file"],
    ["Plan.docx", "word_file"],
    ["Deck.pptx", "powerpoint_file"],
  ])("keeps it as it is: its own name, its file, and its text for search and agents: %s", async (name, key) => {
    const made = await importOfficeFile("v1", new File(["x"], name));
    expect(made).toMatchObject({ doc: { id: "d1", title: name }, left: [] });
    expect(upload.mock.calls.map(([f]) => (f as { name: string }).name)).toEqual([name]);
    expect(sent().at(-1)).toEqual({ vault_id: "v1", title: name, content: `---\n${key}: "/assets/${name}"\n---\n\n# Report\n\nRevenue grew.\n` });
  });

  it("uploads nothing when there is no room for the document", async () => {
    json.mockRejectedValue(new ApiError("You have 200 documents.", 409));
    await expect(importOfficeFile("v1", report)).rejects.toThrow("You have 200 documents.");
    expect(upload).not.toHaveBeenCalled();
  });

  it("comes in when it is scanned, and says what cannot be searched", async () => {
    Object.assign(read, { markdown: "", scanned: true });
    const { left } = await importOfficeFile("v1", report);
    expect(left).toEqual(["Report (1).pdf is scanned. You can read it here, but search and agents find no text in it."]);
    expect(fileOf(sent().at(-1)!.content)?.path).toBe("/assets/Report (1).pdf");
  });

  it("keeps the first of its text when that is longer than a document may be", async () => {
    read.markdown = "word ".repeat(50_000);
    json.mockRejectedValueOnce(new ApiError("Too long.", 413));
    const { left } = await importOfficeFile("v1", report);
    expect(left[0]).toContain("only its first 100,000 characters");
    expect(sent().at(-1)!.content.length).toBeLessThan(100_000);
  });

  it("makes no document when the file itself is refused", async () => {
    upload.mockResolvedValue({ ok: false, reason: "Too big." });
    await expect(importOfficeFile("v1", report)).rejects.toThrow("Too big.");
    expect(sent().every((body) => body.check)).toBe(true);
  });
});
