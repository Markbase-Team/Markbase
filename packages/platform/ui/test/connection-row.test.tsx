// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectButton, Connected, ConnectionRow } from "../src/connection-row";

// A row in the Connections lists: mark, name, one line, and what is on the
// right — Connected, or a highlighted Connect that says what it connects.

afterEach(() => cleanup());

describe("ConnectionRow", () => {
  it("shows its name and line, and what sits on the right", () => {
    const onClick = vi.fn();
    render(
      <ul>
        <ConnectionRow testId="a" mark={<i />} name="Cursor" meta="IDE" trailing={<ConnectButton name="Cursor" onClick={onClick} />} />
        <ConnectionRow testId="b" mark={<i />} name="Codex" meta="Used today" trailing={<Connected />} />
        <ConnectionRow testId="c" mark={<i />} name="Plain" meta="Nothing on the right" />
      </ul>
    );
    expect(screen.getByTestId("a").textContent).toBe("CursorIDEConnect");
    fireEvent.click(screen.getByRole("button", { name: "Connect Cursor" }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("b").textContent).toBe("CodexUsed todayConnected");
    expect(screen.getByTestId("c").textContent).toBe("PlainNothing on the right");
  });
});
