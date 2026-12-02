// @vitest-environment jsdom
import "./setup";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ShellChromeProvider } from "@markbase/ui/shell-chrome";
import { AccountFooter } from "../../src/ui/account-footer";
import { DocsHeader } from "../../src/ui/docs-header";

// What the documents sidebar shows of the shell's own chrome when the shell
// has no rail: the account row at its foot, and the brand opening its header.
// Nothing of either when the shell keeps them, or has none.

const chrome = { account: <button type="button">ada@example.com</button>, brand: <span>Markbase</span> };

describe("AccountFooter", () => {
  it("shows the shell's account row", () => {
    render(
      <ShellChromeProvider value={chrome}>
        <AccountFooter className="w-64" />
      </ShellChromeProvider>
    );
    const row = screen.getByRole("button", { name: "ada@example.com" });
    expect(row.parentElement?.className).toContain("w-64");
  });

  it("shows nothing when the shell has no account row to hand on", () => {
    const { container } = render(<AccountFooter />);
    expect(container.innerHTML).toBe("");
  });
});

describe("DocsHeader's brand", () => {
  const header = () => <DocsHeader isDesktop={false} canCreate onNewFolder={() => {}} onNewDoc={() => {}} />;

  it("opens the row when the shell hands one on", () => {
    render(<ShellChromeProvider value={chrome}>{header()}</ShellChromeProvider>);
    expect(screen.getByText("Markbase")).toBeTruthy();
  });

  it("is absent otherwise", () => {
    render(header());
    expect(screen.queryByText("Markbase")).toBeNull();
  });
});
