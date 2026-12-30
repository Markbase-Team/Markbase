// @vitest-environment jsdom
import "./setup";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultMeta } from "../../src/ui/new-vault-modal";

// Inviting someone from the vault's people: told that it was emailed when it
// was, and otherwise given the link to send.

const URL_ = "https://markbase.so/v/tok";
let emailed = true;
const request = vi.fn(async (_path: string, _init?: { method: string; body?: string }) => ({ ok: true, json: async () => ({ invite: { url: URL_ }, emailed }) }));
const people = { kind: "team", role: "owner", me: "olga", people: [{ id: "olga", name: "Olga", email: "olga@example.com", role: "owner", capability: "owner" }], invites: [] as object[] };
const OWNER = people.people;
vi.mock("@markbase/shared/api-client", () => ({ api: { request: (path: string, init?: { method: string; body?: string }) => request(path, init), json: async () => people } }));
const success = vi.fn();
vi.mock("sonner", () => ({ toast: { success: (m: string) => success(m), error: vi.fn() } }));

vi.mock("../../src/ui/doc-list-fetch", () => ({ fetchDocList: async () => ({ docs: [{ id: "d1", title: "Plan", path: "Plan.md" }] }) }));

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
  people.people = OWNER;
  request.mockClear();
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
    people.invites = [{ id: "i1", email: "tim@example.com", expires_at, url: URL_, capability: "viewer" }];
    render(<VaultPeopleDialog vault={{ id: "v1", name: "Work" } as VaultMeta} onClose={() => {}} onChanged={() => {}} onLeft={() => {}} />);
    await screen.findByText("tim@example.com");
  };

  it("shows its link, with a button that copies it", async () => {
    await show("2999-01-01T00:00:00Z");
    expect(screen.getByText(URL_)).not.toBeNull();
    expect(screen.getByText("Invited to view")).not.toBeNull();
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

describe("the first invite", () => {
  it("carries the access chosen along with what to share", async () => {
    people.kind = "personal";
    const onChanged = vi.fn();
    render(<VaultPeopleDialog vault={{ id: "v1", name: "Work" } as VaultMeta} onClose={() => {}} onChanged={onChanged} onLeft={() => {}} />);
    await screen.findByText("Olga");
    fireEvent.keyDown(screen.getByRole("button", { name: "What they can do" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Can comment" }));
    fireEvent.change(screen.getByLabelText("Email address to invite"), { target: { value: "tim@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Invite" }));
    fireEvent.click(await screen.findByLabelText(/Everything in Knowledge/));
    fireEvent.click(await screen.findByRole("button", { name: "Share 1 file and invite" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(JSON.parse(request.mock.calls.at(-1)![1]!.body!)).toEqual({ email: "tim@example.com", capability: "commenter", share: [{ id: "d1", path: "Plan.md" }] });
    people.kind = "team";
  });
});

describe("what a person may do", () => {
  const TIM = { id: "tim", name: "Tim", email: "tim@example.com", role: "member", capability: "commenter" };
  const show = () => render(<VaultPeopleDialog vault={{ id: "v1", name: "Work" } as VaultMeta} onClose={() => {}} onChanged={() => {}} onLeft={() => {}} />);
  const open = async (menu: string) => fireEvent.keyDown(await screen.findByRole("button", { name: menu }), { key: "Enter" });

  it("is chosen with the invite, and is to edit unless changed", async () => {
    await invite();
    expect(JSON.parse(request.mock.calls[0][1]!.body!)).toEqual({ email: "tim@example.com", capability: "editor" });
    await open("What they can do");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Can view" }));
    success.mockReset();
    fireEvent.change(screen.getByLabelText("Email address to invite"), { target: { value: "uma@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Invite" }));
    await waitFor(() => expect(success).toHaveBeenCalled());
    expect(JSON.parse(request.mock.calls[1][1]!.body!)).toEqual({ email: "uma@example.com", capability: "viewer" });
  });

  it("is changed from their row, and choosing what they have asks nothing", async () => {
    people.people = [...OWNER, TIM];
    show();
    await open("What Tim can do");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Can comment" }));
    expect(request).not.toHaveBeenCalled();
    await open("What Tim can do");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Can edit" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/v1/vaults/v1/people/tim", expect.objectContaining({ method: "PATCH", body: '{"capability":"editor"}' })));
  });

  it("is shown to a member, about everyone", async () => {
    people.people = [...OWNER, TIM, { ...TIM, id: "uma", name: "Uma", email: "uma@example.com", capability: "viewer" }];
    Object.assign(people, { role: "member", me: "tim" });
    show();
    expect(await screen.findByText("Can view")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Your place in this vault" }).textContent).toBe("Can comment");
    expect(screen.queryByLabelText("Email address to invite")).toBeNull();
    Object.assign(people, { role: "owner", me: "olga" });
  });
});
