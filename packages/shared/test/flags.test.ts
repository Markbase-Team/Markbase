import { describe, expect, it } from "vitest";
import { FLAG_NAMES, flagsOnFor, isFlagName } from "../src/flags";

// Which flags are on for a person: on for everyone, or naming them, and only
// names the code knows.

describe("isFlagName", () => {
  it("knows the flags the code gates on", () => {
    for (const name of FLAG_NAMES) expect(isFlagName(name)).toBe(true);
  });

  it("refuses anything else", () => {
    for (const name of ["", "Connections", "nope", null, undefined]) expect(isFlagName(name)).toBe(false);
  });
});

describe("flagsOnFor", () => {
  it("is on for everyone once enabled", () => {
    expect(flagsOnFor([{ name: "connections", enabled: true, user_ids: [] }], "u1")).toEqual(["connections"]);
  });

  it("is on for the people it names while off for everyone", () => {
    const rows = [{ name: "connections", enabled: false, user_ids: ["u1"] }];
    expect(flagsOnFor(rows, "u1")).toEqual(["connections"]);
    expect(flagsOnFor(rows, "u2")).toEqual([]);
  });

  it("treats a missing list as naming nobody", () => {
    expect(flagsOnFor([{ name: "connections", enabled: false, user_ids: null }], "u1")).toEqual([]);
  });

  it("drops a row the code does not know", () => {
    expect(flagsOnFor([{ name: "retired", enabled: true, user_ids: [] }], "u1")).toEqual([]);
  });
});
