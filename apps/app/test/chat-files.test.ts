import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { keepChatFiles } from "../src/chat-files";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "chat-files-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const bytes = (text: string) => new Uint8Array(Buffer.from(text));
/** The paths the note names. */
const paths = (note: string) => [...note.matchAll(/ at `([^`]+)`/g)].map((m) => m[1]);

it("copies a file into the vault's hidden folder, with what is shown of it", async () => {
  const from = join(dir, "Demo.mov");
  writeFileSync(from, "a video");
  const { note, looks } = await keepChatFiles(dir, [{ name: "Demo.mov", kind: "video", from, seconds: 2, stills: [0.5, 1.5], looks: [{ mediaType: "image/jpeg", data: "b25l" }, { mediaType: "image/jpeg", data: "dHdv" }] }]);
  const [path] = paths(note);
  // In full: from a shorter one, Claude looked in the wrong folder first.
  expect(path.startsWith(join(dir, ".chat/files/"))).toBe(true);
  expect(path).toMatch(/\/\w{8}\/Demo\.mov$/);
  expect(readFileSync(path, "utf8")).toBe("a video");
  expect(looks.map((l) => readFileSync(l.path!, "utf8"))).toEqual(["one", "two"]);
  expect(note).toContain("pictures 1 to 2, from 0:00, 0:01");
});

it("shows Claude a short PDF whole, and puts its text beside it for the others", async () => {
  const pdf = { name: "Plan.pdf", kind: "pdf" as const, bytes: bytes("%PDF"), looks: [], text: "[Page 1]\nHello" };
  const { note, looks } = await keepChatFiles(dir, [{ ...pdf, pages: 20 }]);
  expect(looks).toEqual([{ mediaType: "application/pdf", data: Buffer.from("%PDF").toString("base64") }]);
  const [path, text] = paths(note);
  expect(text).toBe(`${path}.txt`);
  expect(readFileSync(text, "utf8")).toBe("[Page 1]\nHello");
  // A long one, and one that could not be opened (it would fail every message after it), only as files.
  expect((await keepChatFiles(dir, [{ ...pdf, pages: 21 }, { ...pdf, text: undefined }])).looks).toEqual([]);
});

it("keeps a name that would leave the folder or hide in it out of the path", async () => {
  const files = ["../../etc/passwd", ".env", "a:b\u202fc.txt", `${"x".repeat(300)}.pdf`].map((name) => ({ name, kind: "file" as const, bytes: bytes("x"), looks: [] }));
  const names = paths((await keepChatFiles(dir, files)).note).map((p) => p.slice(join(dir, ".chat/files/12345678/").length));
  expect(names.slice(0, 3)).toEqual(["etc passwd", "env", "a b c.txt"]);
  expect(names[3]).toBe(`${"x".repeat(120)}.pdf`);
});

it("fails on a file that is gone, and says nothing for a message with none", async () => {
  await expect(keepChatFiles(dir, [{ name: "a", kind: "file", from: join(dir, "gone"), looks: [] }])).rejects.toThrow();
  expect(await keepChatFiles(dir, [])).toEqual({ note: "", looks: [] });
});
