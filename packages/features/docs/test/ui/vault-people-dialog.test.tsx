// @vitest-environment jsdom
import "./setup";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultMeta } from "../../src/ui/new-vault-modal";

// Inviting someone from the vault's people: told that it was emailed when it
// was, and otherwise given the link to send.

const URL_ = "https://markbase.so/v/tok";
let emailed = true;
const request = vi.fn(async () => ({ ok: true, json: async () => ({ invite: { url: URL_ }, emailed }) }));
const people = { kind: "team", role: "owner", me: "olga", people: [{ id: "olga", name: "Olga", email: "olga@example.com", role: "owner" }], invites: [] };
vi.mock("@markbase/shared/api-client", () => ({ api: { request: () => request(), json: async () => people } }));
const success = vi.fn();
vi.mock("sonner", () => ({ toast: { success: (m: string) => success(m), error: vi.fn() } }));

const { VaultPeopleDialog } = await import("../../src/ui/vault-people-dialog");
const writeText = vi.fn<(text: string) => Promise<void>>();

async function invite() {
  render(<VaultPeopleDialog vault={{ id: "v1", name: "Work" } as VaultMeta} onClose={() => {}} onChanged={() => {}} onLeft={() => {}} />);
  fireEvent.change(await screen.findByLabelText("Email address to invite"), { target: { value: "tim@example.com" } });
  await screen.findByText("Olga");
  fireEvent.click(screen.getByRole("button", { name: "Invite" }));
  await waitFor(() => expect(success).toHaveBeenCalled());
}

beforeEach(() => {
  emailed = true;
  success.mockReset();
  writeText.mockReset().mockResolvedValue();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

describe("inviting someone to a vault", () => {
  it("says it was emailed, and leaves the clipboard alone", async () => {
    await invite();
    expect(success).toHaveBeenCalledWith("Invite emailed to tim@example.com");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies the link to send when it was not", async () => {
    emailed = false;
    await invite();
    expect(writeText).toHaveBeenCalledWith(URL_);
    expect(success).toHaveBeenCalledWith("Invite link copied. Send it to them.");
  });

  it("says where the link is when it could not be copied either", async () => {
    emailed = false;
    writeText.mockRejectedValue(new Error("denied"));
    await invite();
    expect(success).toHaveBeenCalledWith("Invite made. Copy its link and send it to them.");
  });
});
