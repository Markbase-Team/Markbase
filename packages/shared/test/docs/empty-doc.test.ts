import { describe, expect, it } from "vitest";
import { docJsonIsValid, emptyDoc, emptyDocJson } from "../../src/docs";

// A server page hands the empty document to the editor as its first frame.
// React only passes plain objects across that line, and ProseMirror's `attrs`
// have no prototype: every guest share link answered 500 because of it.

/** Every object in a value, itself included. */
function objectsIn(value: unknown): object[] {
  if (typeof value !== "object" || value === null) return [];
  return [value, ...Object.values(value).flatMap(objectsIn)];
}

const isPlain = (o: object): boolean =>
  Array.isArray(o) || Object.getPrototypeOf(o) === Object.prototype;

describe("emptyDocJson", () => {
  it("holds only plain objects, so React can pass it to a client component", () => {
    const objects = objectsIn(emptyDocJson());
    expect(objects.length).toBeGreaterThan(1);
    expect(objects.every(isPlain)).toBe(true);
  });

  it("is the empty document the editor opens", () => {
    expect(docJsonIsValid(emptyDocJson())).toBe(true);
    expect(JSON.stringify(emptyDocJson())).toBe(JSON.stringify(emptyDoc()));
  });

  it("is a new object each time, so one reader cannot change another's", () => {
    expect(emptyDocJson()).not.toBe(emptyDocJson());
  });
});
