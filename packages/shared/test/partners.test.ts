import { describe, expect, it } from "vitest";
import { formatRequestAllowance, isPartnerId, partnerOfUtm, PARTNERS } from "../src/partners";

// Partners: the list the code knows, and the utm_source that names one.

describe("partners", () => {
  it("knows Hirey and its allowance", () => {
    expect(PARTNERS.hirey).toEqual({ name: "Hirey", requestAllowance: 5000 });
    expect(formatRequestAllowance("hirey")).toBe("5,000");
  });

  it("names a partner only by its exact id", () => {
    expect(isPartnerId("hirey")).toBe(true);
    expect(isPartnerId("Hirey")).toBe(false);
    expect(isPartnerId("toString")).toBe(false);
    expect(isPartnerId(null)).toBe(false);
    expect(isPartnerId(undefined)).toBe(false);
  });

  it("reads a utm_source in any case, and nothing else", () => {
    expect(partnerOfUtm("hirey")).toBe("hirey");
    expect(partnerOfUtm(" HiRey ")).toBe("hirey");
    expect(partnerOfUtm("reddit")).toBeNull();
    expect(partnerOfUtm("")).toBeNull();
    expect(partnerOfUtm(null)).toBeNull();
    expect(partnerOfUtm(undefined)).toBeNull();
  });
});
