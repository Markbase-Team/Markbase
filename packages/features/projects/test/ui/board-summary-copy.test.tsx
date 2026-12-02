// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The board's "Summarize" report: once a summary is generated, its Copy puts
// the summary's markdown on the clipboard. What the board loads around it
// (projects, agents, realtime, the editors, the kanban) is mocked away.

vi.mock("../../src/ui/projects-context", () => ({ useProjects: () => ({ projects: [], addProject: () => {}, patchProject: () => {} }) }));
vi.mock("../../src/ui/ticket-changes", () => ({ onTicketChanges: () => () => {} }));
vi.mock("../../src/ui/ticket-chat", () => ({ TicketChat: () => null }));
vi.mock("@markbase/ui/kanban", () => ({ Kanban: () => null }));
vi.mock("@markbase/ui/app-header", () => ({ AppHeader: () => null }));
vi.mock("@markbase/ui/navigation", () => ({ useNavigation: () => ({ routes: { board: (slug?: string) => `/board/${slug ?? ""}` } }) }));
vi.mock("@markbase/ui/markdown-editor", () => ({
  MarkdownEditor: ({ value }: { value: string }) => <pre data-testid="summary-text">{value}</pre>,
}));
vi.mock("@markbase/ui/use-agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/ui/use-agent-sessions")>()),
  useAgentSessions: () => ({ sessions: [], canDispatch: false, reload: () => {} }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const { AdminClient } = await import("../../src/ui/board");

const SUMMARY = "# Done this month\n\n- Shipped Connections";
let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body = url.includes("/summary") ? { summary: SUMMARY, count: 2 } : url.includes("/tickets") ? { tickets: [] } : {};
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
});

describe("AdminClient's summary", () => {
  it("copies the generated summary", async () => {
    render(<AdminClient initialTickets={[]} userEmail="o@example.com" />);
    fireEvent.click(screen.getByRole("button", { name: /Summarize/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Generate summary/ }));
    expect((await within(dialog).findByTestId("summary-text")).textContent).toBe(SUMMARY);
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy" }));
    await act(async () => {});
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(SUMMARY));
  });
});
