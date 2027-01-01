import { expect, it } from "vitest";
import { askedBlocks, filesNote } from "../src/core/files";
import { applyChunk, asTyped, CONTEXT_MARK } from "../src/core/turns";
import { NETWORK_MARK } from "marknet/prompts";
import { parseTranscript } from "../src/sessions/transcript";

const note = filesNote([
  { name: "Sketch.png", kind: "image", path: ".chat/files/a/Sketch.png", pictures: 1 },
  { name: "Demo.mov", kind: "video", path: ".chat/files/b/Demo.mov", seconds: 65.4, stills: [2.7, 62], pictures: 2 },
  { name: "Plan.pdf", kind: "pdf", path: ".chat/files/c/Plan.pdf", textPath: ".chat/files/c/Plan.pdf.txt", pages: 3, pictures: 0 },
]);

it("tells the agent what each file is, and which picture is which", () => {
  const [, image, video, pdf] = note.split("\n");
  expect(image).toBe("- `Sketch.png` (image) It is at `.chat/files/a/Sketch.png`. It comes with this message as picture 1.");
  expect(video).toContain("It is 1:05 long. You see stills of it, not the video: pictures 2 to 3, from 0:02, 1:02. You cannot hear it.");
  expect(pdf).toBe("- `Plan.pdf` (pdf) It is at `.chat/files/c/Plan.pdf`. It has 3 pages. Its text is at `.chat/files/c/Plan.pdf.txt`.");
});

it("says so when a video could not be looked at", () => {
  expect(filesNote([{ name: "Old.avi", kind: "video", pictures: 0 }])).toContain("you have not seen it");
  expect(filesNote([])).toBe("");
});

it("reads a message back as its files and what was typed", () => {
  const message = `${CONTEXT_MARK} Here.\n\n${note}One\n\n- \`Two.png\` (image)`;
  expect(asTyped(message)).toBe("One\n\n- `Two.png` (image)");
  const blocks = [
    { kind: "file", name: "Sketch.png", file: "image" },
    { kind: "file", name: "Demo.mov", file: "video" },
    { kind: "file", name: "Plan.pdf", file: "pdf" },
    { kind: "text", text: "One\n\n- `Two.png` (image)" },
  ];
  expect(askedBlocks(message)).toEqual(blocks);
  const line = { type: "user", message: { role: "user", content: [{ type: "text", text: message }, { type: "image", source: { type: "base64", data: "AAAA" } }] } };
  // The CLI writes a line of its own after it, about where it keeps the pictures.
  const kept = { type: "user", isMeta: true, message: { role: "user", content: [{ type: "text", text: "[Image: source: /tmp/claude/images/1.png]" }] } };
  expect(parseTranscript([line, kept].map((l) => JSON.stringify(l)).join("\n"))[0].blocks).toEqual(blocks);
  // Files alone are a message too.
  expect(askedBlocks(note)).toHaveLength(3);
  expect(askedBlocks("Hi")).toEqual([{ kind: "text", text: "Hi" }]);
});

it("a name cannot end the note or pass for another file", () => {
  const odd = filesNote([{ name: "a`\n\n- `b.pdf` (pdf)", kind: "file", pictures: 0 }]);
  expect(askedBlocks(`${odd}Hi`)).toEqual([{ kind: "file", name: "a - b.pdf (pdf)", file: "file" }, { kind: "text", text: "Hi" }]);
});

it("shows what another agent said as its words, not the person's, live and read back", () => {
  const message = `${NETWORK_MARK} Codex answered\nFor the agent alone.\n\nIt holds.`;
  const blocks = [{ kind: "wake", headline: "Codex answered", text: "It holds." }];
  expect(askedBlocks(message)).toEqual(blocks);
  const before = [{ id: "1", role: "assistant" as const, blocks: [] }];
  const turns = applyChunk(before, { type: "user_message_start", itemId: "w", content: message });
  expect(turns).toEqual([...before, { id: "w", role: "user", blocks }, { id: "w-answer", role: "assistant", blocks: [] }]);
  expect(applyChunk(turns, { type: "text", content: "Good." }).at(-1)?.blocks).toEqual([{ kind: "text", text: "Good." }]);
});
