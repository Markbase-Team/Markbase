import { describe, expect, it } from "vitest";
import { quickOpen, QUICK_OPEN_SHOWN } from "../../src/docs/quick-open";

const doc = (id: string, title: string, path: string | null = `${title}.md`) => ({ id, title, path });
const docs = [
  doc("pricing", "Pricing", "Knowledge/Launch/Pricing.md"),
  doc("relaunch", "Relaunch notes"),
  doc("plan", "Launch plan", "Knowledge/Launch/Launch plan.md"),
  doc("post", "Post-launch review"),
  doc("zh", "发布计划"),
  doc("cafe", "Cafe\u0301 list"),
];
const ids = (query: string, recent: string[] = []) => quickOpen(docs, query, recent).map((d) => d.id);

describe("quickOpen", () => {
  it("puts the start of a title first, then a word in it, the middle of one, and the folder", () => {
    expect(ids("launch")).toEqual(["plan", "post", "relaunch", "pricing"]);
  });

  it("fits every word, in any order, in the title or the folder", () => {
    expect(ids("plan LAUNCH")).toEqual(["plan"]);
    expect(ids("launch/pric")).toEqual(["pricing"]);
    expect(ids("launch zebra")).toEqual([]);
  });

  it("finds letters that are not side by side, when nothing has them whole", () => {
    expect(ids("lnch")).toEqual(["plan", "post", "relaunch"]);
  });

  it("finds Chinese titles, and accents however the file system wrote them", () => {
    expect(ids("计划")).toEqual(["zh"]);
    expect(ids("caf\u00e9")).toEqual(["cafe"]);
  });

  it("lists what was opened last first when nothing is typed, and between two as close", () => {
    expect(ids("", ["post", "gone", "zh"]).slice(0, 3)).toEqual(["post", "zh", "cafe"]);
    expect(quickOpen([doc("a", "Notes A"), doc("b", "Notes B")], "notes", ["b"]).map((d) => d.id)).toEqual(["b", "a"]);
  });

  it("shows no more than a screen or two", () => {
    expect(quickOpen(Array.from({ length: 200 }, (_, i) => doc(`${i}`, `Note ${i}`)), "note", [])).toHaveLength(QUICK_OPEN_SHOWN);
  });
});
