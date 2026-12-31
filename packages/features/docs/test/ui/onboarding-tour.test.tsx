// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TOUR_LINK_LINE, TOUR_OUTDATED_LINE } from "@markbase/shared/docs";

// The tour against a page with the controls it points at: it moves on when a
// person uses one, waits for them otherwise, and is never stuck on one that is
// not there. jsdom draws nothing, so every element is given a box.

const track = vi.fn();
vi.mock("../../src/funnels", () => ({ docsFunnel: { track: (...a: [string, string, object?]) => track(...a) } }));
const { OnboardingTour, TOUR_STEPS, startOfTour } = await import("../../src/ui/onboarding-tour");

const chip = (line: string) =>
  `<div class="doc-change"><p>${line} x</p><details class="doc-change-chip"><summary>Markbase's Claude</summary><div class="doc-change-pop"><button class="doc-change-review-accept">Accept</button></div></details></div>`;
const PAGE = `<ul><li><button>The doc</button></li></ul>
  <div class="ProseMirror">${chip(TOUR_LINK_LINE)}${chip(TOUR_OUTDATED_LINE)}</div>
  <button aria-label="Document actions"></button><button aria-label="Timeline"></button>
  <button aria-label="Comments"></button><button aria-label="Open in agent"></button>`;

let page: HTMLDivElement;
beforeEach(() => {
  track.mockReset();
  localStorage.clear();
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  page = document.createElement("div");
  page.innerHTML = PAGE;
  document.body.append(page);
});
afterEach(() => {
  page.remove();
  vi.restoreAllMocks();
});

const tour = (over: Partial<Parameters<typeof OnboardingTour>[0]> = {}) => <OnboardingTour userId="u1" surface="web" docTitle="The doc" onDoc playEdit={async () => {}} onDone={() => {}} {...over} />;
const $ = (selector: string) => page.querySelector(selector)!;
const openChange = (line: string) => {
  const change = [...page.querySelectorAll(".doc-change")].find((c) => c.textContent?.includes(line))!;
  change.querySelector("details")!.open = true;
  return change;
};
/** The tour points at this step's control, which it says once the control is found. */
const at = async (id: string, title: string) => {
  await waitFor(() => expect(track).toHaveBeenCalledWith("tour.step", "web", { step: id }), { timeout: 7000 });
  expect(screen.getByText(title)).toBeTruthy();
};
const accept = (line: string) => {
  const change = openChange(line);
  fireEvent.click(change.querySelector(".doc-change-review-accept")!);
  change.remove();
};

describe("OnboardingTour", () => {
  it("moves on as each control is used, passes over what is not there, and ends", async () => {
    const onDone = vi.fn();
    render(tour({ onDone }));
    await at("link", "Your agent added a missing link");
    openChange(TOUR_LINK_LINE);
    await at("accept_link", "You have the last word");
    accept(TOUR_LINK_LINE);
    await at("outdated", "It keeps old facts up to date");
    openChange(TOUR_OUTDATED_LINE);
    await at("accept_outdated", "Accept the new number");
    accept(TOUR_OUTDATED_LINE);
    // No conflict on this page: on to the menu.
    await at("menu", "Ready to share it?");
    page.insertAdjacentHTML("beforeend", '<div role="menu"></div>');
    await at("activity", "Share, publish or download");
    fireEvent.click($('[aria-label="Timeline"]'));
    await at("comments", "Talk it over in comments");
    fireEvent.click($('[aria-label="Comments"]'));
    await at("agents", "Now do this with your own agent");
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click($('[aria-label="Open in agent"]'));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(track.mock.calls.filter((c) => c[0] === "tour.step").map((c) => (c[2] as { step: string }).step)).toEqual(
      TOUR_STEPS.map((s) => s.id).filter((id) => !id.includes("conflict"))
    );
    expect(track).toHaveBeenLastCalledWith("tour.finish", "web", { step: "agents" });
    expect(startOfTour("u1")).toBe(0);
  }, 15_000);

  it("waits under a dialog, or a phone's menu, that covers the page", async () => {
    render(tour());
    await at("link", "Your agent added a missing link");
    page.insertAdjacentHTML("beforeend", '<div data-slot="sheet-overlay"></div>');
    await waitFor(() => expect(screen.queryByText("Your agent added a missing link")).toBeNull());
    $("[data-slot=sheet-overlay]").remove();
    await screen.findByText("Your agent added a missing link");
  });

  it("has the agent make its edit while they watch, then points at it", async () => {
    const link = [...page.querySelectorAll(".doc-change")].find((c) => c.textContent?.includes(TOUR_LINK_LINE))!;
    const line = document.createElement("p");
    line.textContent = `${TOUR_LINK_LINE}.`;
    link.replaceWith(line);
    let arrive = () => {};
    const playEdit = vi.fn(() => new Promise<void>((done) => (arrive = done)));
    render(tour({ playEdit }));
    await waitFor(() => expect(playEdit).toHaveBeenCalledTimes(1));
    expect(track.mock.calls).toEqual([["tour.start", "web", { step: "link" }]]);
    expect(screen.queryByText("Your agent added a missing link")).toBeNull();
    // While it types, the mark has its place on the page but is hidden.
    const mark = link.querySelector<HTMLElement>(".doc-change-chip")!;
    mark.style.visibility = "hidden";
    line.replaceWith(link);
    act(arrive);
    await new Promise((done) => setTimeout(done, 200));
    expect(screen.queryByText("Your agent added a missing link")).toBeNull();
    mark.style.visibility = "";
    await at("link", "Your agent added a missing link");
    expect(playEdit).toHaveBeenCalledTimes(1);
    expect(track.mock.calls.filter((c) => c[0] === "tour.start")).toHaveLength(1);
  });

  it("goes on to the next change at once when that edit cannot be made", async () => {
    const link = [...page.querySelectorAll(".doc-change")].find((c) => c.textContent?.includes(TOUR_LINK_LINE))!;
    link.outerHTML = `<p>${TOUR_LINK_LINE}.</p>`;
    render(tour({ playEdit: () => Promise.reject(new Error("offline")) }));
    await at("outdated", "It keeps old facts up to date");
  });

  it("points back at a change whose panel was closed before it was accepted", async () => {
    render(tour());
    await screen.findByText("Your agent added a missing link");
    const change = openChange(TOUR_LINK_LINE);
    await screen.findByText("You have the last word");
    change.querySelector("details")!.open = false;
    expect(await screen.findByText("Your agent added a missing link")).toBeTruthy();
    expect(track.mock.calls.filter((c) => c[0] === "tour.start")).toHaveLength(1);
  });

  it("carries on where they were after a reload, for that account alone", async () => {
    const first = render(tour());
    await screen.findByText("Your agent added a missing link");
    openChange(TOUR_LINK_LINE);
    await screen.findByText("You have the last word");
    first.unmount();
    expect(startOfTour("u1")).toBe(1);
    expect(startOfTour("u2")).toBe(0);
    render(tour());
    await screen.findByText("You have the last word");
  });

  it("skipping goes to the last step, on the agent button, which has nothing left to skip", async () => {
    const onDone = vi.fn();
    render(tour({ onDone }));
    await at("link", "Your agent added a missing link");
    fireEvent.click(screen.getByText("Skip tour"));
    expect(track).toHaveBeenLastCalledWith("tour.skip", "web", { step: "link" });
    await at("agents", "Now do this with your own agent");
    expect(screen.getByText("10 of 10")).toBeTruthy();
    expect(screen.queryByText("Skip tour")).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click($('[aria-label="Open in agent"]'));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(track.mock.calls.some((c) => c[0] === "tour.finish")).toBe(false);
  });

  it("skipping from another document goes there too, with no way back asked of them", async () => {
    const view = render(tour());
    await at("link", "Your agent added a missing link");
    view.rerender(tour({ onDoc: false }));
    await screen.findByText("Pick up where you left off");
    fireEvent.click(screen.getByText("Skip tour"));
    await at("agents", "Now do this with your own agent");
  });

  it("stops before the agent button while something else is shown, then goes on from there", async () => {
    const onLast = vi.fn();
    const onDone = vi.fn();
    const view = render(tour({ part: "document", onLast, onDone }));
    await at("link", "Your agent added a missing link");
    fireEvent.click(screen.getByRole("button", { name: /skip/i }));
    await waitFor(() => expect(onLast).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("status")).toBeNull();
    view.rerender(tour({ part: "waiting", onLast, onDone }));
    fireEvent.click($('[aria-label="Open in agent"]'));
    await new Promise((done) => setTimeout(done, 50));
    expect(onDone).not.toHaveBeenCalled();
    view.rerender(tour({ part: "all", onLast, onDone }));
    await at("agents", "Now do this with your own agent");
    fireEvent.click($('[aria-label="Open in agent"]'));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    // They skipped it, so it is not counted as finished.
    expect(track).not.toHaveBeenCalledWith("tour.finish", "web", expect.anything());
    expect(onLast).toHaveBeenCalledTimes(1);
  });

  it("shows the way back when they leave the document, and waits there", async () => {
    const view = render(tour());
    await screen.findByText("Your agent added a missing link");
    $(".ProseMirror").remove();
    view.rerender(tour({ onDoc: false }));
    expect(await screen.findByText("Pick up where you left off")).toBeTruthy();
    await act(() => new Promise((r) => setTimeout(r, 2500)));
    expect(screen.getByText("Pick up where you left off")).toBeTruthy();
    expect(startOfTour("u1")).toBe(0);
  }, 10_000);
});
