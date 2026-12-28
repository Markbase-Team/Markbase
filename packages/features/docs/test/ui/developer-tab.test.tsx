// @vitest-environment jsdom
import "./setup";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DOC_ENDPOINTS } from "@markbase/shared/docs";
import { SHARED_SCOPE } from "../../src/ui/scope";

// The Developer tab: a key, a first dream to paste, and the calls, for a
// vault whose owner has dreams. The vault's answer and the site's address are faked.

let runs: () => Promise<{ starts: boolean }>;
const asked = vi.fn();
vi.mock("@markbase/ui/app-cache", async (real) => ({ ...(await real<typeof import("@markbase/ui/app-cache")>()), cachedGet: (url: string) => (asked(url), runs()) }));
let origin: string | null = "https://notes.example.com";
vi.mock("../../src/ui/site-origin", () => ({ useSiteOrigin: () => origin }));

const { DeveloperTab, DOCUMENT_CALLS, DREAM_CALLS } = await import("../../src/ui/developer-tab");
const { DocsPortsProvider, browserDocsPorts } = await import("../../src/ui/ports");

beforeEach(() => {
  runs = async () => ({ starts: true });
  asked.mockClear();
  origin = "https://notes.example.com";
});

describe("DeveloperTab", () => {
  it("shows no dream API where dreams are not on, nobody answers, or no vault of theirs is open", async () => {
    const off = /Dreams are not on for this vault/;
    runs = async () => ({ starts: false });
    const first = render(<DeveloperTab vaultId="v1" />);
    expect(await screen.findByText(off)).toBeTruthy();
    expect(asked).toHaveBeenCalledWith("/api/v1/vaults/v1/runs");
    expect(screen.queryByTestId("dream-api-guide")).toBeNull();
    first.unmount();
    runs = async () => Promise.reject(new Error("offline"));
    const second = render(<DeveloperTab vaultId="v1" />);
    expect(await screen.findByText(off)).toBeTruthy();
    second.unmount();
    asked.mockClear();
    for (const vaultId of [null, SHARED_SCOPE]) {
      const { unmount } = render(<DeveloperTab vaultId={vaultId} />);
      expect(screen.getByText(off)).toBeTruthy();
      unmount();
    }
    expect(asked).not.toHaveBeenCalled();
  });

  it("asks again for another vault", async () => {
    const { rerender } = render(<DeveloperTab vaultId="v1" />);
    expect(await screen.findByTestId("dream-api-guide")).toBeTruthy();
    runs = async () => ({ starts: false });
    rerender(<DeveloperTab vaultId="v2" />);
    expect(screen.getByLabelText("Loading")).toBeTruthy();
    expect(await screen.findByText(/Dreams are not on for this vault/)).toBeTruthy();
  });

  it("copies the first step, for this instance", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<DeveloperTab vaultId="v1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy: Make a vault" }));
    await waitFor(() => expect(writeText.mock.lastCall?.[0]).toContain('MARKBASE="https://notes.example.com/api/v1"'));
  });

  it("says where the documents are, and lists the calls for them apart from the dream's", async () => {
    render(<DeveloperTab vaultId="v1" />);
    expect(await screen.findByText(/Your documents stay in your Markbase vault/)).toBeTruthy();
    for (const [group, ids] of [["Documents and vaults", DOCUMENT_CALLS], ["Dreams", DREAM_CALLS]] as const) {
      const shown = within(screen.getByRole("group", { name: group })).getAllByRole("listitem");
      expect(shown).toHaveLength(ids.length);
      for (const [i, id] of ids.entries()) {
        const { method, path, summary } = DOC_ENDPOINTS.find((e) => e.id === id)!;
        for (const words of [method, path, summary]) expect(shown[i].textContent).toContain(words);
      }
    }
  });

  it("opens the website's API keys page, and the full reference", async () => {
    const openExternal = vi.fn();
    render(
      <DocsPortsProvider value={{ ...browserDocsPorts, links: { ...browserDocsPorts.links, openExternal } }}>
        <DeveloperTab vaultId="v1" />
      </DocsPortsProvider>
    );
    fireEvent.click(await screen.findByRole("button", { name: "Get an API key" }));
    expect(openExternal).toHaveBeenCalledWith("https://notes.example.com/dashboard/api-keys");
    fireEvent.click(screen.getByRole("button", { name: "OpenAPI file" }));
    expect(openExternal).toHaveBeenLastCalledWith("https://notes.example.com/api/v1/openapi.json");
  });

  it("waits for the site's address", async () => {
    origin = null;
    render(<DeveloperTab vaultId="v1" />);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    expect(screen.getByLabelText("Loading")).toBeTruthy();
  });
});
