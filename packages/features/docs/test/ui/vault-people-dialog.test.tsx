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
const people = { kind: "team", role: "owner", me: "olga", people: [{ id: "olga", name: "Olga", email: "olga@example.com", role: "owner" }], invites: [] as { id: string; email: string; expires_at: string; url: string }[] };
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
  people.invites = [];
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
    expect(success).toHaveBeenCalledWith("Invite made. Copy the link below and send it to them.");
  });
});

describe("an invite nobody has taken up", () => {
  const show = async (expires_at: string) => {
    people.invites = [{ id: "i1", email: "tim@example.com", expires_at, url: URL_ }];
    render(<VaultPeopleDialog vault={{ id: "v1", name: "Work" } as VaultMeta} onClose={() => {}} onChanged={() => {}} onLeft={() => {}} />);
    await screen.findByText("tim@example.com");
  };

  it("shows its link, with a button that copies it", async () => {
    await show("2999-01-01T00:00:00Z");
    expect(screen.getByText(URL_)).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy the invite link for tim@example.com" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(URL_));
  });

  it("shows no link once it has run out", async () => {
    await show("2020-01-01T00:00:00Z");
    expect(screen.getByText("Expired")).not.toBeNull();
    expect(screen.queryByText(URL_)).toBeNull();
    expect(screen.queryByRole("button", { name: /Copy the invite link/ })).toBeNull();
  });

  it("can be cancelled", async () => {
    await show("2999-01-01T00:00:00Z");
    fireEvent.keyDown(screen.getByRole("button", { name: "Invite for tim@example.com" }), { key: "Enter" });
    fireEvent.click(await screen.findByText("Cancel invite"));
    await waitFor(() => expect(request).toHaveBeenCalled());
  });
});
