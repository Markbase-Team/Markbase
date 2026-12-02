// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CopyField } from "../src/copy-field";

// A value to paste somewhere else, with its copy button, under a label when
// it has one.

afterEach(() => cleanup());

describe("CopyField", () => {
  it("shows the value with its copy button, under its label", () => {
    const { container, rerender } = render(<CopyField label="Secret" value="mbw_s3cret" copyLabel="Copy the secret" testId="v" />);
    expect(screen.getByText("Secret")).toBeTruthy();
    expect(screen.getByTestId("v").textContent).toBe("mbw_s3cret");
    expect(screen.getByRole("button", { name: "Copy the secret" })).toBeTruthy();
    rerender(<CopyField value="claude mcp add" copyLabel="Copy the command" />);
    expect(screen.queryByText("Secret")).toBeNull();
    expect(container.textContent).toBe("claude mcp add");
  });
});
