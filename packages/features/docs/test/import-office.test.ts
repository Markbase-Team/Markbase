import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@markbase/shared/api-client";
import { pdfFileOf } from "@markbase/shared/docs/pdf-file";

// What an import sends, in which order, and what it says when a part is refused.

const json = vi.fn();
const upload = vi.fn();
vi.mock("@markbase/shared/api-client", async (original) => ({ ...(await original<typeof import("@markbase/shared/api-client")>()), api: { json: (...a: [string, RequestInit?]) => json(...a) } }));
vi.mock("@markbase/shared/docs", async (original) => ({ ...(await original<typeof import("@markbase/shared/docs")>()), uploadAssetFile: (_: object, f: { name: string }) => upload(f) }));
vi.mock("../src/ui/read-office", async (original) => ({
  ...(await original<typeof import("../src/ui/read-office")>()),
  readOfficeFile: async (file: File) => file.name.endsWith(".pdf") ? pdf : ({ markdown: "# Deck\n\n![](image1.png)\n", pictures: [{ name: "image1.png", data: new Blob(["p"]) }], unshown: 0 }),
}));
const pdf = { markdown: "# Report\n\nRevenue grew.\n", pictures: [], unshown: 0, scanned: false };
const { importOfficeFile, keptFileUrl } = await import("../src/ui/import-office");

const deck = new File(["x"], "Deck.pptx");
const sent = () => json.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string) as { check?: boolean; content: string });

beforeEach(() => {
  vi.clearAllMocks();
  json.mockImplementation(async (_: string, init: RequestInit) => ((JSON.parse(init.body as string) as { check?: boolean }).check ? { fits: true } : { doc: { id: "d1", title: "Deck" } }));
  upload.mockImplementation(async ({ name }: { name: string }) => ({ ok: true, asset: { path: `assets/${name}`, url: null } }));
});

describe("importing a file", () => {
  it("keeps the file and its pictures, and links them from the document", async () => {
    const made = await importOfficeFile("v1", deck);
    expect(made).toMatchObject({ doc: { id: "d1", title: "Deck" }, left: [] });
    expect(upload.mock.calls.map(([f]) => (f as { name: string }).name)).toEqual(["Deck.pptx", "Deck 1.png"]);
    expect(sent().at(-1)!.content).toBe("# Deck\n\nImported from [Deck.pptx](<assets/Deck.pptx>).\n\n![](<assets/Deck 1.png>)\n");
  });

  it("uploads nothing when there is no room for the document", async () => {
    json.mockRejectedValue(new ApiError("You have 200 documents.", 409));
    await expect(importOfficeFile("v1", deck)).rejects.toThrow("You have 200 documents.");
    expect(upload).not.toHaveBeenCalled();
  });

  it("brings the text in when the files are refused, and says so", async () => {
    upload.mockResolvedValue({ ok: false, reason: "Too big." });
    const { left } = await importOfficeFile("v1", deck);
    expect(left).toEqual(["The text of Deck.pptx is in, but not the file itself. Too big.", "A picture in Deck.pptx could not be brought in."]);
    expect(sent().at(-1)!.content).toBe("# Deck\n");
  });
});

describe("importing a PDF", () => {
  const report = new File(["x"], "Report (1).pdf");
  const read = { ...pdf };
  beforeEach(() => void Object.assign(pdf, read));

  it("stays a PDF: its own name, its file, and the text of its pages for search and agents", async () => {
    const { left } = await importOfficeFile("v1", report);
    expect(left).toEqual([]);
    expect(sent().at(-1)).toEqual({ vault_id: "v1", title: "Report (1).pdf", content: '---\npdf_file: "/assets/Report (1).pdf"\n---\n\n# Report\n\nRevenue grew.\n' });
  });

  it("comes in when it is scanned, and says what cannot be searched", async () => {
    Object.assign(pdf, { markdown: "", scanned: true });
    const { left } = await importOfficeFile("v1", report);
    expect(left).toEqual(["Report (1).pdf is scanned. You can read it here, but search and agents find no text in it."]);
    expect(pdfFileOf(sent().at(-1)!.content)).toBe("/assets/Report (1).pdf");
  });

  it("keeps the first of its text when that is longer than a document may be", async () => {
    pdf.markdown = "word ".repeat(50_000);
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

it("finds the kept file by its path, and asks for no other kind", async () => {
  json.mockResolvedValue({ assets: [{ path: "assets/Deck.pptx", url: "https://files/x" }] });
  expect(await keptFileUrl("v1", "dashboard/documents/assets/Deck.pptx")).toBe("https://files/x");
  expect(json).toHaveBeenCalledWith("/api/v1/assets?vault=v1&path=assets%2FDeck.pptx");
  expect(await keptFileUrl("v1", "Some note")).toBeNull();
});
