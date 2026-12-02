// @vitest-environment jsdom
import "./setup";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WebhookConnection } from "@markbase/shared/docs";
import { fakeNavigation, withNavigation } from "./fakes";

// Under the Properties: a document naming files or a service, in a vault with
// no tool to bring their events, is told so with the way to Connections. The
// flag and the vault's connections are faked.

let on = true;
let runbooks = true;
vi.mock("@markbase/ui/flags", () => ({ useFlags: () => [...(on ? ["connections"] : []), ...(runbooks ? ["runbooks"] : [])] }));
let listed: WebhookConnection[] = [];
const json = vi.fn(async (_path: string) => ({ webhooks: listed }));
vi.mock("@markbase/shared/api-client", () => ({ api: { json: (path: string) => json(path) } }));

const { ConnectHint, missingTools } = await import("../../src/ui/connect-hint");

const GITHUB: WebhookConnection = { id: "w1", source: "github", vault_id: "v1", repository: "acme/api", url: "u", created_at: "2026-11-30T00:00:00Z", last_received_at: null };
const GRAFANA: WebhookConnection = { ...GITHUB, id: "w2", source: "grafana", repository: null };

beforeEach(() => {
  on = true;
  runbooks = true;
  listed = [];
  json.mockClear();
});

const hint = (vaultId: string | null, data: Record<string, string | string[]>) =>
  render(withNavigation(fakeNavigation(), <ConnectHint vaultId={vaultId} data={data} />));

describe("missingTools", () => {
  it("names the tools set properties wait for and the vault lacks", () => {
    const none = { github: null, grafana: null };
    expect(missingTools({ covers: ["src/a.ts"], service: "api" }, none).map((n) => n.source)).toEqual(["github", "grafana"]);
    expect(missingTools({ covers: [], service: " " }, none)).toEqual([]);
    expect(missingTools({ covers: ["a"], service: "api" }, { github: GITHUB, grafana: GRAFANA })).toEqual([]);
    expect(missingTools({ service: 3 }, none)).toEqual([]);
  });
});

describe("ConnectHint", () => {
  it("links to the vault's Connections for each tool it lacks", async () => {
    hint("v1", { covers: ["src/a.ts"], service: "api" });
    const github = await screen.findByRole("link", { name: "Connect GitHub" });
    expect(github.getAttribute("href")).toBe("/connections?vault=v1");
    expect(screen.getByRole("link", { name: "Connect Grafana OnCall" })).toBeTruthy();
    expect(screen.getByTestId("connect-hint").textContent).toContain("to see this service's incidents.");
    expect(json).toHaveBeenCalledWith("/api/v1/docs/webhooks?vault=v1");
  });

  it("says nothing once the vault has the tools", async () => {
    listed = [GITHUB, GRAFANA];
    hint("v1", { covers: ["src/a.ts"], service: "api" });
    await vi.waitFor(() => expect(json).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId("connect-hint")).toBeNull();
  });

  it("asks nothing with either flag off, no vault, or nothing set", () => {
    on = false;
    hint("v1", { service: "api" });
    on = true;
    runbooks = false;
    hint("v1", { service: "api" });
    runbooks = true;
    hint(null, { service: "api" });
    hint("v1", { status: "stable" });
    expect(json).not.toHaveBeenCalled();
    expect(screen.queryByTestId("connect-hint")).toBeNull();
  });
});
