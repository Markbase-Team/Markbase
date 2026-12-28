// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OPENER_FALLBACK, OPENER_WAITING } from "@markbase/docs/ui/onboarding-dialog";
import { MarkdownFiles } from "../src/renderer/dashboard/markdown-files";

// Settings › Markdown files, over a fake of the bridge.

afterEach(cleanup);

async function draw(current: boolean | null, accept: () => Promise<boolean> = async () => true) {
  const defaultOpener = {
    status: vi.fn(async () => "skip" as const),
    markAnswered: vi.fn(async () => {}),
    current: vi.fn(async () => current),
    accept: vi.fn(accept),
  };
  await act(async () => void render(<MarkdownFiles defaultOpener={defaultOpener} />));
  return defaultOpener;
}

const button = () => screen.queryByRole("button", { name: "Open .md files with Markbase" });

it("only says so where .md files open here already", async () => {
  await draw(true);
  expect(screen.getByText(/opens in Markbase/)).toBeTruthy();
  expect(button()).toBeNull();
});

it("shows nothing where this app cannot be the default", async () => {
  await draw(null);
  expect(screen.queryByText("Markdown files")).toBeNull();
});

it("makes this app the default, waiting while macOS asks", async () => {
  let answer: (ok: boolean) => void = () => {};
  const opener = await draw(false, () => new Promise((r) => (answer = r)));
  fireEvent.click(button()!);
  expect(screen.getByText(OPENER_WAITING)).toBeTruthy();
  await act(async () => answer(true));
  expect(opener.accept).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/opens in Markbase/)).toBeTruthy();
  expect(button()).toBeNull();
});

it("gives the Finder route when macOS did not take it, and can try again", async () => {
  await draw(false, async () => false);
  await act(async () => fireEvent.click(button()!));
  expect(screen.getByText(OPENER_FALLBACK)).toBeTruthy();
  expect(button()).toBeTruthy();
});
