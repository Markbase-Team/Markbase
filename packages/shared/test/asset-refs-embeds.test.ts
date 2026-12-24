import { describe, expect, it } from "vitest";
import { attachmentDir, embedPathBeside, embedResolver, embedRefsIn, referencedAssets, resolveEmbed } from "../src/asset-refs";

// Obsidian's `![[diagram.png]]` names a file by its name, not its path, so it is
// resolved against the files the vault holds, the way Obsidian resolves it. The
// daemon (which to upload) and the API (which a document shows) both ask here.

const FILES = [
  "attachments/diagram.png",
  "notes/diagram.png",
  "notes/sub/Photo.JPG",
  "deep/a/b/attachments/chart.png",
  "x/chart.png",
  "root.png",
];

describe("attachmentDir", () => {
  it("reads each form of Obsidian's setting", () => {
    expect(attachmentDir("notes/a.md", "/")).toBe("");
    expect(attachmentDir("notes/a.md", "./")).toBe("notes");
    expect(attachmentDir("a.md", ".")).toBe("");
    expect(attachmentDir("notes/a.md", "./img")).toBe("notes/img");
    expect(attachmentDir("notes/a.md", " attachments/ ")).toBe("attachments");
  });
});

describe("resolveEmbed", () => {
  it("looks in the attachment folder first for a bare name", () => {
    expect(resolveEmbed("notes/a.md", "diagram.png", { paths: FILES, attachmentFolder: "attachments" })).toBe(
      "attachments/diagram.png"
    );
  });

  it("then beside the document, then from the vault root", () => {
    expect(resolveEmbed("notes/a.md", "diagram.png", { paths: FILES })).toBe("notes/diagram.png");
    expect(resolveEmbed("notes/a.md", "attachments/diagram.png", { paths: FILES })).toBe("attachments/diagram.png");
    expect(resolveEmbed("notes/a.md", "root.png", { paths: FILES, attachmentFolder: "nowhere" })).toBe("root.png");
  });

  it("then anywhere by name, shortest path first, ignoring case", () => {
    expect(resolveEmbed("other/a.md", "chart.png", { paths: FILES })).toBe("x/chart.png");
    expect(resolveEmbed("other/a.md", "attachments/chart.png", { paths: FILES })).toBe("deep/a/b/attachments/chart.png");
    expect(resolveEmbed("a.md", "photo.jpg", { paths: FILES })).toBe("notes/sub/Photo.JPG");
    expect(resolveEmbed("notes/a.md", "sub/photo.jpg", { paths: FILES })).toBe("notes/sub/Photo.JPG");
  });

  it("settles a tie by name, and prefers the exact case", () => {
    expect(resolveEmbed("a.md", "chart.png", { paths: ["y/chart.png", "x/chart.png"] })).toBe("x/chart.png");
    expect(resolveEmbed("a.md", "a.png", { paths: ["A.png", "a.png"] })).toBe("a.png");
    expect(resolveEmbed("a.md", "A.PNG", { paths: ["a.png", "A.png"] })).toBe("A.png");
  });

  it("ignores a heading and a Windows separator, and refuses what is not there", () => {
    expect(resolveEmbed("a.md", "notes\\diagram.png#x", { paths: FILES })).toBe("notes/diagram.png");
    expect(resolveEmbed("a.md", "missing.png", { paths: FILES })).toBeNull();
    expect(resolveEmbed("a.md", "#only", { paths: FILES })).toBeNull();
    expect(resolveEmbed("a/b.md", "../../root.png", { paths: FILES })).toBeNull();
  });
});

describe("embedRefsIn / referencedAssets", () => {
  it("adds what a document's embeds name, given the files", () => {
    const resolve = embedResolver({ paths: FILES });
    expect(embedRefsIn("notes/a.md", "![[diagram.png]] ![x](y.png) ![[gone.png]]", resolve)).toEqual([
      "notes/diagram.png",
    ]);
    const docs = [{ path: "notes/a.md", markdown: "![[diagram.png|300]]\n![p](pic.png)" }];
    expect([...referencedAssets(docs)]).toEqual(["notes/pic.png"]);
    expect([...referencedAssets(docs, { paths: FILES, attachmentFolder: "attachments" })]).toEqual([
      "notes/pic.png",
      "attachments/diagram.png",
    ]);
  });
});

describe("embedPathBeside", () => {
  it("is the target as written, in the document's folder", () => {
    expect(embedPathBeside("Ada/Trip.md", "beach.png")).toBe("Ada/beach.png");
    expect(embedPathBeside("Trip.md", "photos\\beach.png#x")).toBe("photos/beach.png");
  });

  it("is null outside the folder, or for no name at all", () => {
    expect(embedPathBeside("Trip.md", "../beach.png")).toBeNull();
    expect(embedPathBeside("Trip.md", "..")).toBeNull();
    expect(embedPathBeside("Trip.md", "#x")).toBeNull();
  });
});
