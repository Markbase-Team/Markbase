// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { documentsNotice, documentsRefusal, fileSizeRefusal, storageRefusal } from "@markbase/shared/limits";
import { LimitText } from "../../src/ui/limit-text";

afterEach(cleanup);

describe("LimitText", () => {
  it.each([documentsRefusal(200).error, documentsNotice(160)!, storageRefusal(500 * 1024 * 1024).error])("makes the pricing address a link, and keeps the rest: %s", (sentence) => {
    const { container } = render(<LimitText>{sentence}</LimitText>);
    const link = screen.getByRole("link", { name: "markbase.so/pricing" });
    expect(link.getAttribute("href")).toBe("https://markbase.so/pricing");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(container.textContent).toBe(sentence.replace("https://", ""));
  });

  it("leaves a sentence without it as it is", () => {
    const { error } = fileSizeRefusal({ name: "talk.mov", bytes: 12 * 1024 * 1024 });
    const { container } = render(<LimitText>{error}</LimitText>);
    expect(container.textContent).toBe(error);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
