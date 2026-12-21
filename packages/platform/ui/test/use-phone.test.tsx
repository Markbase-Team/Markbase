// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePhone } from "../src/use-phone";

// A phone is known by its browser once mounted; a narrow window on a computer is not one.

afterEach(() => vi.restoreAllMocks());

describe("usePhone", () => {
  it("is true in a phone's browser", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile/15E148 Safari/604.1");
    expect(renderHook(() => usePhone()).result.current).toBe(true);
  });

  it("is false on a computer, whatever the width", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/156.0.0.0 Safari/537.36");
    window.innerWidth = 375;
    expect(renderHook(() => usePhone()).result.current).toBe(false);
  });
});
