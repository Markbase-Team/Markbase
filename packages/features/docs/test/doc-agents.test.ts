// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { checkpoint, createDoc, docExtensions, getMarkdown, markdownToDoc, observeMarkdown, setMarkdown, type AgentHere, type WholeEdit } from "@markbase/shared/docs";
import { placesOf } from "../src/ui/agent-edits";
import { WikiLink } from "../src/ui/wiki-link";
import { DocAgents, setAgentsHere, showAgentEdits } from "../src/ui/doc-agents";

const edit = (writer: string, before: string, after: string, byAgent = true): WholeEdit => ({ index: 1, at: 0, writer, byAgent, before, after });
const read = (md: string, p: { from: number; to: number }) => markdownToDoc(md).textBetween(p.from, p.to, "|");

describe("where an agent's edit landed", () => {
  it("is the words that changed, whole", () => {
    const after = "# Plan\n\nStatus: daft\n";
    const [p] = placesOf([edit("A", "# Plan\n\nStatus: draft\n", after)], markdownToDoc(after));
    expect(read(after, p)).toBe("daft");
  });

  it("does not split an emoji", () => {
    const after = "| a |\n| --- |\n| A7🟦 |\n";
    const [p] = placesOf([edit("A", "| a |\n| --- |\n| A7🟥 |\n", after)], markdownToDoc(after));
    expect(read(after, p)).toMatch(/🟦$/u);
  });

  it("is a place for each of two edits that came together, and none for a person's", () => {
    const zero = "one\n\ntwo\n\nthree\n";
    const first = "one\n\ntwo\n\nthree more\n";
    const second = "one and a half\n\ntwo\n\nthree more\n";
    const third = "zero\n\none and a half\n\ntwo\n\nthree more\n";
    const places = placesOf([edit("A", zero, first), edit("B", first, second), edit("Sam", second, third, false)], markdownToDoc(third));
    expect(places.map((p) => [p.who, read(third, p).trim()])).toEqual([["A", "more"], ["B", "and a half"]]);
  });

  it("is a place for each passage one edit changed, and not what is between them", () => {
    const after = "one more\n\ntwo\n\nthree more\n";
    const places = placesOf([edit("A", "one\n\ntwo\n\nthree\n", after)], markdownToDoc(after));
    expect(places.map((p) => [p.who, read(after, p).trim()])).toEqual([["A", "more"], ["A", "more"]]);
  });

  it("allows for what the reader typed since", () => {
    const after = "one\n\ntwo more\n";
    const shown = "typing here one\n\ntwo more\n";
    const [p] = placesOf([edit("A", "one\n\ntwo\n", after)], markdownToDoc(shown));
    expect(read(shown, p).trim()).toBe("more");
  });
});

describe("an agent's edit in the editor", () => {
  let editor: Editor;
  let doc: Y.Doc;
  let stop: () => void;
  const start = "First line.\n\n- one\n";

  beforeEach(() => {
    vi.useFakeTimers();
    doc = createDoc(start);
    checkpoint(doc, { author: "Host" });
    editor = new Editor({ element: document.createElement("div"), extensions: [...docExtensions, DocAgents, WikiLink.configure({ titleOf: (name) => (name === "Beta FAQ" ? "Beta FAQ" : null) })], content: markdownToDoc(start).toJSON() });
    // The binding shows the text while the update is applied; showAgentEdits comes after it.
    observeMarkdown(doc, () => editor.commands.setContent(markdownToDoc(getMarkdown(doc)).toJSON(), { emitUpdate: false }));
    stop = showAgentEdits(editor, doc);
  });
  afterEach(() => {
    stop();
    editor.destroy();
    vi.useRealTimers();
  });

  /** An edit made elsewhere, as it comes off the channel. */
  function arrives(markdown: string, agent = "Ada", origin = "remote"): void {
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    const had = Y.encodeStateVector(other);
    setMarkdown(other, markdown);
    checkpoint(other, { agents: [agent] });
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other, had), origin);
  }
  const hidden = () => [...editor.view.dom.querySelectorAll(".doc-agent-unwritten")].map((e) => e.textContent).join("");
  const ink = () => [...editor.view.dom.querySelectorAll(".doc-agent-ink")].map((e) => e.textContent).join("");

  it("is typed out while the document has it whole, then its ink goes", () => {
    arrives("First line. And a good deal more was said after it.\n\n- one\n- two whole words\n");
    expect(editor.getText()).toContain("two whole words");
    expect(hidden()).toContain("two whole words");
    vi.advanceTimersByTime(600);
    const partly = ink();
    expect(partly.length).toBeGreaterThan(5);
    expect(hidden()).toContain("two whole words");
    vi.advanceTimersByTime(3_000);
    expect(hidden()).toBe("");
    expect(ink()).toContain("two whole words");
    vi.advanceTimersByTime(6_000);
    expect(ink()).toBe("");
  });

  it("types a link's name without its brackets, and the link is a title once it is typed", () => {
    arrives("First line in the [[Beta FAQ]].\n\n- one\n");
    const seen = () => {
      const line = editor.view.dom.querySelector("p")!.cloneNode(true) as Element;
      line.querySelectorAll(".doc-agent-unwritten, .wikilink-syntax, .wikilink-source, .hidden-source-end").forEach((el) => el.remove());
      return line.textContent!;
    };
    const steps = new Set<string>();
    for (let i = 0; i < 200; i++) {
      steps.add(seen());
      vi.advanceTimersByTime(20);
    }
    // What is there only ever grows, letter by letter.
    expect([...steps].filter((s) => !"First line in the Beta FAQ.".startsWith(s.replace(/\.$/, "")))).toEqual([]);
    expect([...steps].some((s) => /Beta?\.$|Be\.$|Beta F/.test(s))).toBe(true);
    expect(seen()).toBe("First line in the Beta FAQ.");
    expect(editor.view.dom.querySelector("[data-wiki-target]")?.textContent).toBe("Beta FAQ");
  });

  it("is typed out at its own pace while the ink of an edit before it dries", () => {
    arrives("First line. Said.\n\n- one\n", "Ada");
    vi.advanceTimersByTime(2_000);
    arrives("First line. Said.\n\n- one, and a good deal more was said after it\n", "Linus");
    vi.advanceTimersByTime(400);
    const partly = hidden().length;
    expect(partly).toBeGreaterThan(0);
    vi.advanceTimersByTime(200);
    expect(hidden().length).toBeLessThan(partly);
    vi.advanceTimersByTime(1_000);
    expect(hidden()).toBe("");
  });

  it("keeps its ink to itself when two edits around it arrive in one update", () => {
    const page = (a: string, b: string, c: string) => `${a}\n\n| x | y |\n| --- | --- |\n| A1${b} | A2${c} |\n\nLast.\n`;
    arrives(page("First line.", "⬜", "⬜"));
    vi.advanceTimersByTime(20_000);
    arrives(page("Ours now.", "⬜", "⬜"), "Ada");
    vi.advanceTimersByTime(3_000);
    arrives(page("Theirs now.", "⬜", "🟦"), "Linus");
    vi.advanceTimersByTime(1_000);
    expect(ink()).not.toMatch(/A1|x|y/);
  });

  it("keeps its ink to itself when one of the edits around it adds a paragraph", () => {
    const page = (first: string, middle: string, end: string) => `${first}\n\nsteady\n\n${middle}\n\nstill\n\nlast${end}\n`;
    arrives(page("one", "two", ""));
    vi.advanceTimersByTime(20_000);
    arrives(page("one", "two by Ada", ""));
    vi.advanceTimersByTime(3_000);
    arrives(page("zero\n\none", "two by Ada", " words"), "Linus");
    vi.advanceTimersByTime(20);
    const adas = [...editor.view.dom.querySelectorAll(".doc-agent-ink--drying")].map((e) => e.textContent?.trim());
    expect(adas).toEqual(["by Ada"]);
  });

  it("is only there, not typed, when it was missed and fetched later", () => {
    arrives("First line. More.\n\n- one\n", "Ada", "catch-up");
    expect(hidden() + ink()).toBe("");
  });

  it("goes on from the draft the reader saw", () => {
    const here: AgentHere = { name: "Ada", doing: "writing", quote: "First line.", draft: "First line. Twelve words", lastAt: 0 };
    setAgentsHere(editor, [here]);
    expect(editor.view.dom.querySelector(".doc-agent-draft")?.textContent).toBe(" Twelve words");
    expect(editor.getText()).not.toContain("Twelve");
    arrives("First line. Twelve words in all, and not one of them wasted on anyone.\n\n- one\n");
    expect(editor.view.dom.querySelector(".doc-agent-draft")).toBeNull();
    expect(ink()).toContain("Twelve words");
  });

  it("leaves the text alone when someone types during it", () => {
    arrives("First line. And a good deal more was said after it.\n\n- one\n");
    editor.commands.insertContentAt(1, "Hi. ");
    vi.advanceTimersByTime(10_000);
    expect(editor.getText()).toContain("Hi. First line. And a good deal more was said after it.");
    expect(hidden()).toBe("");
  });
});

