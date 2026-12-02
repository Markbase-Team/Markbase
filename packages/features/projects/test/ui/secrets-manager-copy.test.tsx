// @vitest-environment jsdom
import "./setup";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Secret } from "../../src/ui/project-context";

// A project's secrets: Copy puts the plaintext on the clipboard, revealing it
// first when it isn't shown yet, and says why when it can't.

const SECRET: Secret = { id: "s1", name: "STRIPE_KEY", description: "", preview: "sk_…1234", created_at: "2026-11-30T00:00:00Z", updated_at: "2026-11-30T00:00:00Z" };
vi.mock("../../src/ui/project-context", () => ({
  useProject: () => ({ secrets: [SECRET], secretsLoading: false, addSecret: async () => true, removeSecret: () => {} }),
}));
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) } }));

const { SecretsManager } = await import("../../src/ui/secrets-manager");

let writeText: ReturnType<typeof vi.fn>;
let reveal: { ok: boolean; body: { value?: string; error?: string } };
const fetchMock = vi.fn(async () => ({ ok: reveal.ok, json: async () => reveal.body }));

beforeEach(() => {
  toastSuccess.mockReset();
  toastError.mockReset();
  fetchMock.mockClear();
  reveal = { ok: true, body: { value: "sk_live_secret" } };
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  vi.stubGlobal("fetch", fetchMock);
});

const click = async (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await act(async () => {});
};

describe("SecretsManager's Copy", () => {
  it("reveals a hidden secret, then copies its plaintext", async () => {
    render(<SecretsManager configured />);
    await click("Copy");
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/secrets/s1/reveal", { method: "POST" });
    expect(writeText).toHaveBeenCalledWith("sk_live_secret");
    expect(toastSuccess).toHaveBeenCalledWith("Copied");
  });

  it("copies a secret already shown without asking for it again", async () => {
    render(<SecretsManager configured />);
    await click("Reveal");
    fetchMock.mockClear();
    await click("Copy");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith("sk_live_secret");
  });

  it("says why when the secret can't be revealed, and copies nothing", async () => {
    reveal = { ok: false, body: { error: "Vault locked" } };
    render(<SecretsManager configured />);
    await click("Copy");
    expect(toastError).toHaveBeenCalledWith("Vault locked");
    expect(writeText).not.toHaveBeenCalled();
  });
});
