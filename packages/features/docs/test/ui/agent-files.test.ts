// @vitest-environment jsdom
import { expect, it } from "vitest";
import { hostedFiles, hostedRefusal, kindOfFile, momentsOf } from "../../src/ui/agent-files";
import type { AgentFile } from "../../src/ui/ports";

const file = (name: string, kind: AgentFile["kind"], more: Partial<AgentFile> = {}): AgentFile => ({ name, kind, file: new File(["abc"], name), looks: [], ...more });
const look = (bytes: number) => ({ mediaType: "image/jpeg" as const, data: "A".repeat((bytes * 4) / 3) });

it("knows a file by its type, or by its name when the system gives none", () => {
  const kinds = [["a.png", "image/png"], ["a.heic", ""], ["a.MOV", ""], ["a", "video/mp4"], ["a.pdf", ""], ["a.docx", "application/zip"]];
  expect(kinds.map(([name, type]) => kindOfFile({ name, type }))).toEqual(["image", "image", "video", "video", "pdf", "file"]);
});

it("spreads a video's stills over it, twelve at the most", () => {
  expect(momentsOf(3)).toEqual([0.5, 1.5, 2.5]);
  expect(momentsOf(0)).toEqual([0]);
  const long = momentsOf(1200);
  expect(long).toHaveLength(12);
  expect([long[0], long[11]]).toEqual([50, 1150]);
});

it("says why Markbase's own agent cannot take a file", () => {
  const MB = 1024 * 1024;
  expect(hostedRefusal(file("Plan.pdf", "pdf", { pages: 15 }), [])).toBeNull();
  expect(hostedRefusal(file("Clip.mp4", "video", { looks: [look(1000)] }), [])).toBeNull();
  expect(hostedRefusal(file("Notes.txt", "file", { text: "Hi" }), [])).toBeNull();
  expect(hostedRefusal(file("Book.pdf", "pdf", { pages: 300 }), [])).toContain("has 300 pages");
  expect(hostedRefusal(file("Locked.pdf", "pdf"), [])).toContain("password");
  expect(hostedRefusal(file("Old.avi", "video"), [])).toContain("your browser can't open");
  expect(hostedRefusal(file("Budget.xlsx", "file"), [])).toContain("can't open Budget.xlsx");
  expect(hostedRefusal(file("Log.txt", "file", { text: "x".repeat(40_001) }), [])).toContain("too long");
  const big = file("One.jpg", "image", { looks: [look(2 * MB)] });
  expect(hostedRefusal(big, [])).toBeNull();
  expect(hostedRefusal(big, [big])).toContain("3 MB together");
});

it("tells it what the files are, with the text of the ones that are text", async () => {
  const { prompt, files } = await hostedFiles([file("Plan.pdf", "pdf", { pages: 2 }), file("Notes.txt", "file", { text: "Buy coffee." }), file("A.jpg", "image", { looks: [look(3)] })], "Sum it up");
  expect(files).toEqual([{ mediaType: "application/pdf", data: btoa("abc") }, { mediaType: "image/jpeg", data: "AAAA" }]);
  expect(prompt).toContain("- `Plan.pdf` (pdf) It has 2 pages.\n");
  expect(prompt).toContain("- `A.jpg` (image) It comes with this message as picture 1.\n\n[The text of `Notes.txt`]\nBuy coffee.\n");
  expect(prompt.endsWith("\n\nSum it up")).toBe(true);
  expect(await hostedFiles([], "Hi")).toEqual({ prompt: "Hi", files: [] });
});
