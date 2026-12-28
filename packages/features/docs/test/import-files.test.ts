import { beforeEach, describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";

const json = vi.fn();
vi.mock("@markbase/shared/api-client", async (original) => ({ ...(await original<typeof import("@markbase/shared/api-client")>()), api: { json: (...a: [string, RequestInit]) => json(...a) } }));

const { createNotes, notesFromPick, readPickedFolder, readZip } = await import("../src/ui/import-files");

const ID = "0123456789abcdef0123456789abcdef";

/** A File as a folder pick gives it: its text, and its path inside the folder. */
function picked(path: string, text: string): File {
  const f = new File([text], path.split("/").pop() ?? path);
  Object.defineProperty(f, "webkitRelativePath", { value: path });
  return f;
}

beforeEach(() => json.mockReset());

describe("reading what was picked", () => {
  it("reads only the markdown of a picked folder, by its path in the folder", async () => {
    const files = await readPickedFolder([picked("Work/Home.md", "# Home"), picked("Work/a.png", "x"), new File(["# Loose"], "Loose.md")]);
    expect(files).toEqual([
      { path: "Work/Home.md", text: "# Home" },
      { path: "Loose.md", text: "# Loose" },
    ]);
  });

  it("opens a zip inside a zip, the way a large Notion export comes", () => {
    const inner = zipSync({ [`Wiki ${ID}.md`]: strToU8("# Wiki"), "Tasks.csv": strToU8("a,b") });
    expect(readZip(zipSync({ "Part-1.zip": inner, "top.md": strToU8("# Top") }))).toEqual(
      expect.arrayContaining([
        { path: `Wiki ${ID}.md`, text: "# Wiki" },
        { path: "top.md", text: "# Top" },
      ])
    );
  });

  it("turns a Notion zip and an Obsidian folder into notes", async () => {
    const zip = zipSync({ [`Wiki ${ID}.md`]: strToU8("# Wiki") });
    const notion = await notesFromPick([new File([zip], "export.zip"), new File(["x"], "other.txt")], "notion");
    expect(notion).toEqual([{ path: "Wiki.md", title: "Wiki", content: "# Wiki" }]);
    const obsidian = await notesFromPick([picked("Work/Home.md", "# Home")], "obsidian");
    expect(obsidian).toEqual([{ path: "Home.md", title: "Home", content: "# Home" }]);
  });
});

describe("createNotes", () => {
  it("creates each note in the vault, counts the ones that failed, and says how far it got", async () => {
    json.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (String(init?.body).includes("Bad")) throw new Error("refused");
      return {};
    });
    const progress: number[] = [];
    const notes = ["A", "Bad", "C", "D", "E"].map((t) => ({ path: `${t}.md`, title: t, content: `# ${t}` }));
    const result = await createNotes("v1", notes, (done) => progress.push(done));
    expect(result).toEqual({ created: 4, total: 5 });
    expect(progress.sort()).toEqual([1, 2, 3, 4, 5]);
    expect(json).toHaveBeenCalledWith(
      "/api/v1/docs",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ title: "A", content: "# A", path: "A.md", vault_id: "v1" }) })
    );
  });

  it("says why, and stops asking once the account is full", async () => {
    const { ApiError } = await import("@markbase/shared/api-client");
    json.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (String(init?.body).includes("Long")) throw new ApiError("Too long.", 413);
      if (String(init?.body).includes("Full")) throw new ApiError("You have 200 documents.", 409);
      return {};
    });
    const notes = (titles: string[]) => titles.map((t) => ({ path: `${t}.md`, title: t, content: "" }));
    expect(await createNotes("v1", notes(["Long", "B", "C"]), () => {})).toEqual({ created: 2, total: 3, reason: "Too long." });
    json.mockClear();
    expect(await createNotes("v1", notes(Array(50).fill("Full")), () => {})).toEqual({ created: 0, total: 50, reason: "You have 200 documents." });
    expect(json.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("does nothing for no notes", async () => {
    expect(await createNotes("v1", [], () => {})).toEqual({ created: 0, total: 0 });
    expect(json).not.toHaveBeenCalled();
  });
});
